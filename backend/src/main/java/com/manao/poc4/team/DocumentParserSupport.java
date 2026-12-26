package com.manao.poc4.team;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.manao.poc4.api.ApiError;
import com.manao.poc4.api.ApiException;
import java.io.IOException;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayDeque;
import java.util.HexFormat;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.openxml4j.opc.OPCPackage;
import org.apache.poi.openxml4j.opc.PackageAccess;
import org.apache.poi.openxml4j.util.ZipSecureFile;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public final class DocumentParserSupport {
    private static final Logger LOG = LoggerFactory.getLogger(DocumentParserSupport.class);
    static final int MAX_BYTES = 8 * 1024 * 1024;
    static final int MAX_TEXT = 60_000;
    static final int MAX_JPEG_DIMENSION = 16_384;
    static final long MAX_JPEG_PIXELS = 64_000_000L;
    private static final int MAX_PDF_PAGES = 100;
    private static final int MAX_DOCX_BLOCKS = 500;
    private static final int MAX_XLSX_SHEETS = 10;
    private static final int MAX_XLSX_ROWS = 200;
    private static final int MAX_XLSX_COLUMNS = 50;
    private static final int MAX_XLSX_CELL_CHARS = 500;
    private static final Semaphore PARSERS = new Semaphore(2);
    private static final ObjectMapper JSON = new ObjectMapper();

    static {
        ZipSecureFile.setMaxEntrySize(16 * 1024 * 1024);
        ZipSecureFile.setMaxTextSize(2 * 1024 * 1024);
        ZipSecureFile.setMaxFileCount(1000);
    }

    private DocumentParserSupport() {}

    public static boolean tryAcquire() {
        return PARSERS.tryAcquire();
    }

    public static void release() {
        PARSERS.release();
    }

    static Parsed parse(String filename, byte[] bytes) {
        if (bytes.length == 0 || bytes.length > MAX_BYTES) {
            throw error("TEAM_MATERIAL_TOO_LARGE", 422);
        }
        Format format = detect(filename, bytes);
        if (!tryAcquire()) {
            throw error("TEAM_MATERIAL_PARSER_BUSY", 429);
        }
        try {
            return switch (format) {
                case JPEG -> parseJpeg(bytes);
                case PDF -> parsePdf(bytes);
                case DOCX, XLSX -> parseOffice(format, bytes);
            };
        } catch (ApiException exception) {
            throw exception;
        } catch (JpegParseException exception) {
            logRejection("TEAM_MATERIAL_PARSE_FAILED", safeExtension(filename), bytes,
                exception.dimensions(), exception.getMessage());
            throw error("TEAM_MATERIAL_PARSE_FAILED", 422);
        } catch (Exception exception) {
            logRejection("TEAM_MATERIAL_PARSE_FAILED", safeExtension(filename), bytes,
                "n/a", briefReason(exception));
            throw error("TEAM_MATERIAL_PARSE_FAILED", 422);
        } finally {
            release();
        }
    }

    public static AssistantExtraction parseAssistantSpreadsheet(String filename, byte[] bytes) {
        Parsed parsed = parse(filename, bytes);
        if (parsed.format() != Format.XLSX) {
            logRejection("TEAM_MATERIAL_UNSUPPORTED", safeExtension(filename), bytes,
                "n/a", "assistant spreadsheet requires XLSX");
            throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
        }
        return new AssistantExtraction(parsed.text(), parsed.truncated());
    }

    private static Format detect(String filename, byte[] bytes) {
        String extension = rawExtension(filename);
        Format format = switch (extension) {
            case "jpg", "jpeg" -> Format.JPEG;
            case "pdf" -> Format.PDF;
            case "docx" -> Format.DOCX;
            case "xlsx" -> Format.XLSX;
            default -> {
                logRejection("TEAM_MATERIAL_UNSUPPORTED", safeExtension(filename), bytes,
                    "n/a", "unsupported extension");
                throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
            }
        };
        boolean match = switch (format) {
            case JPEG -> bytes.length >= 3 && (bytes[0] & 255) == 255
                && (bytes[1] & 255) == 216 && (bytes[2] & 255) == 255;
            case PDF -> bytes.length >= 5 && new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-");
            case DOCX, XLSX -> bytes.length >= 2 && bytes[0] == 'P' && bytes[1] == 'K';
        };
        if (!match) {
            logRejection("TEAM_MATERIAL_UNSUPPORTED", extension, bytes,
                "n/a", "magic bytes mismatch for " + format.name());
            throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
        }
        return format;
    }

    private static Parsed parseJpeg(byte[] bytes) throws JpegParseException {
        if (bytes.length < 4 || (bytes[0] & 0xFF) != 0xFF || (bytes[1] & 0xFF) != 0xD8) {
            throw new JpegParseException("n/a", "missing JPEG SOI marker");
        }
        int pos = 2;
        int width = 0;
        int height = 0;
        int frameComponents = 0;
        boolean foundSof = false;
        boolean foundSos = false;

        while (pos < bytes.length) {
            // Advance to next marker prefix 0xFF (tolerating extraneous bytes between segments like libjpeg).
            while (pos < bytes.length && (bytes[pos] & 0xFF) != 0xFF) {
                pos++;
            }
            if (pos >= bytes.length) {
                break;
            }
            // Skip one or more 0xFF fill bytes.
            while (pos < bytes.length && (bytes[pos] & 0xFF) == 0xFF) {
                pos++;
            }
            if (pos >= bytes.length) {
                break;
            }
            int marker = bytes[pos++] & 0xFF;
            if (marker == 0x00) {
                // Byte-stuffed 0xFF00 outside a segment; keep scanning.
                continue;
            }
            if (marker == 0xD9) {
                // EOI before finding both SOF and SOS means no valid image scan.
                break;
            }
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) || marker == 0xD8) {
                // Standalone markers without length field (TEM, RST0..RST7, SOI).
                continue;
            }
            if (pos + 2 > bytes.length) {
                throw new JpegParseException(dimensionsLabel(width, height), "truncated JPEG marker length");
            }
            int segmentLength = uint16(bytes, pos);
            if (segmentLength < 2 || pos + segmentLength > bytes.length) {
                throw new JpegParseException(dimensionsLabel(width, height), "truncated JPEG marker segment");
            }
            if (isSofMarker(marker)) {
                if (segmentLength < 8) {
                    throw new JpegParseException("n/a", "truncated JPEG SOF segment");
                }
                int precision = bytes[pos + 2] & 0xFF;
                int sofHeight = uint16(bytes, pos + 3);
                int sofWidth = uint16(bytes, pos + 5);
                int components = bytes[pos + 7] & 0xFF;
                if (precision < 2 || precision > 16) {
                    throw new JpegParseException(dimensionsLabel(sofWidth, sofHeight), "invalid JPEG sample precision");
                }
                if (components != 1 && components != 3 && components != 4) {
                    throw new JpegParseException(dimensionsLabel(sofWidth, sofHeight),
                        "unsupported JPEG component count " + components);
                }
                if (segmentLength != 8 + 3 * components) {
                    throw new JpegParseException(dimensionsLabel(sofWidth, sofHeight), "invalid JPEG SOF length");
                }
                for (int i = 0; i < components; i++) {
                    int sampling = bytes[pos + 8 + i * 3 + 1] & 0xFF;
                    int hSample = (sampling >>> 4) & 0x0F;
                    int vSample = sampling & 0x0F;
                    if (hSample < 1 || hSample > 4 || vSample < 1 || vSample > 4) {
                        throw new JpegParseException(dimensionsLabel(sofWidth, sofHeight),
                            "invalid JPEG component sampling factor");
                    }
                }
                if (sofWidth < 1 || sofHeight < 1) {
                    throw new JpegParseException(dimensionsLabel(sofWidth, sofHeight), "invalid JPEG dimensions");
                }
                if (sofWidth > MAX_JPEG_DIMENSION || sofHeight > MAX_JPEG_DIMENSION
                    || (long) sofWidth * sofHeight > MAX_JPEG_PIXELS) {
                    throw new JpegParseException(dimensionsLabel(sofWidth, sofHeight),
                        "JPEG dimensions exceed limits");
                }
                width = sofWidth;
                height = sofHeight;
                frameComponents = components;
                foundSof = true;
            } else if (marker == 0xDA) {
                // Start of Scan (SOS): verify it follows SOF, has valid header length, and non-empty scan data.
                if (!foundSof) {
                    throw new JpegParseException("n/a", "JPEG SOS encountered before SOF");
                }
                if (segmentLength < 6) {
                    throw new JpegParseException(dimensionsLabel(width, height), "truncated JPEG SOS header");
                }
                int scanComponents = bytes[pos + 2] & 0xFF;
                if (scanComponents < 1 || scanComponents > frameComponents
                    || segmentLength != 6 + 2 * scanComponents) {
                    throw new JpegParseException(dimensionsLabel(width, height), "invalid JPEG SOS header");
                }
                if (pos + segmentLength >= bytes.length) {
                    throw new JpegParseException(dimensionsLabel(width, height), "missing JPEG scan payload");
                }
                foundSos = true;
                break;
            }
            pos += segmentLength;
        }

        if (!foundSof) {
            throw new JpegParseException("n/a", "missing JPEG SOF frame header");
        }
        if (!foundSos) {
            throw new JpegParseException(dimensionsLabel(width, height), "missing JPEG SOS scan header");
        }
        return new Parsed(Format.JPEG, "", false, null);
    }

    private static boolean isSofMarker(int marker) {
        return marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC;
    }

    private static int uint16(byte[] bytes, int offset) {
        return ((bytes[offset] & 0xFF) << 8) | (bytes[offset + 1] & 0xFF);
    }

    private static String rawExtension(String filename) {
        if (filename == null) {
            return "";
        }
        String lower = filename.toLowerCase(Locale.ROOT);
        int dot = lower.lastIndexOf('.');
        return dot < 0 ? "" : lower.substring(dot + 1);
    }

    private static String safeExtension(String filename) {
        String ext = rawExtension(filename).replaceAll("[^a-z0-9_-]", "");
        if (ext.isEmpty()) {
            return "none";
        }
        return ext.length() > 16 ? ext.substring(0, 16) : ext;
    }

    private static String magicHex(byte[] bytes) {
        if (bytes == null || bytes.length == 0) {
            return "empty";
        }
        return HexFormat.of().formatHex(bytes, 0, Math.min(bytes.length, 8));
    }

    private static String dimensionsLabel(int width, int height) {
        return width > 0 || height > 0 ? width + "x" + height : "n/a";
    }

    private static String briefReason(Exception exception) {
        String type = exception.getClass().getSimpleName();
        String message = exception.getMessage();
        if (message == null || message.isBlank()) {
            return type;
        }
        String cleaned = message.replaceAll("[\\r\\n\\t]+", " ").strip();
        if (cleaned.length() > 160) {
            cleaned = cleaned.substring(0, 160);
        }
        return type + ": " + cleaned;
    }

    private static void logRejection(String code, String extension, byte[] bytes, String dimensions, String reason) {
        LOG.warn("team material rejected: code={} extension={} sizeBytes={} magicHex={} dimensions={} reason={}",
            code, extension, bytes == null ? 0 : bytes.length, magicHex(bytes), dimensions, reason);
    }

    private static final class JpegParseException extends IOException {
        private final String dimensions;

        private JpegParseException(String dimensions, String message) {
            super(message);
            this.dimensions = dimensions;
        }

        private String dimensions() {
            return dimensions;
        }
    }

    private static Parsed parsePdf(byte[] bytes) throws IOException {
        try (var document = Loader.loadPDF(bytes)) {
            int pages = document.getNumberOfPages();
            var stripper = new PDFTextStripper();
            stripper.setEndPage(Math.min(pages, MAX_PDF_PAGES));
            var text = new TextBuffer();
            stripper.writeText(document, text);
            return new Parsed(Format.PDF, text.value(), text.truncated || pages > MAX_PDF_PAGES, null);
        }
    }

    private static Parsed parseOffice(Format format, byte[] bytes) throws Exception {
        // File-backed POI keeps unrelated ZIP entries out of heap before they are needed.
        var file = Files.createTempFile("manao-team-material-", ".zip");
        try {
            Files.write(file, bytes);
            try (var archive = new ZipSecureFile(file.toFile())) {
                String mainPart = format == Format.DOCX ? "word/document.xml" : "xl/workbook.xml";
                if (archive.getEntry(mainPart) == null || archive.getEntry("[Content_Types].xml") == null) {
                    logRejection("TEAM_MATERIAL_UNSUPPORTED", format.name().toLowerCase(Locale.ROOT), bytes,
                        "n/a", "missing required OOXML entries");
                    throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
                }
                var entries = archive.getEntries();
                while (entries.hasMoreElements()) {
                    if (entries.nextElement().getSize() > ZipSecureFile.getMaxEntrySize()) {
                        throw new IOException("OOXML entry exceeds size limit");
                    }
                }
            }
            try (var document = OPCPackage.open(file.toFile(), PackageAccess.READ)) {
                return format == Format.DOCX ? parseDocx(document) : parseXlsx(document);
            }
        } finally {
            Files.deleteIfExists(file);
        }
    }

    private static Parsed parseDocx(OPCPackage packageFile) throws IOException {
        try (var document = new XWPFDocument(packageFile)) {
            var text = new TextBuffer();
            var preview = new Preview(Format.DOCX, "blocks");
            int blocks = 0;
            for (var element : document.getBodyElements()) {
                if (!(element instanceof XWPFParagraph) && !(element instanceof XWPFTable)) {
                    continue;
                }
                boolean show = blocks++ < MAX_DOCX_BLOCKS;
                if (!show) {
                    preview.truncated = true;
                }
                if (element instanceof XWPFParagraph paragraph) {
                    String value = paragraph.getText();
                    text.add(value, '\n');
                    if (show) {
                        preview.value(value, "{\"type\":\"paragraph\",\"text\":", "}");
                    }
                } else if (element instanceof XWPFTable table) {
                    boolean showTable = show && preview.open("{\"type\":\"table\",\"rows\":[", "]}");
                    for (var row : table.getRows()) {
                        boolean showRow = showTable && preview.open("[", "]");
                        for (var cell : row.getTableCells()) {
                            String value = cell.getText();
                            text.add(value, '\t');
                            if (showRow) {
                                preview.value(value);
                            }
                        }
                        text.add("", '\n');
                        if (showRow) {
                            preview.close();
                        }
                    }
                    if (showTable) {
                        preview.close();
                    }
                }
            }
            return new Parsed(Format.DOCX, text.value(), text.truncated, preview.finish());
        }
    }

    private static Parsed parseXlsx(OPCPackage packageFile) throws IOException {
        try (var workbook = new XSSFWorkbook(packageFile)) {
            var formatter = new DataFormatter(Locale.ROOT);
            formatter.setUseCachedValuesForFormulaCells(true);
            var text = new TextBuffer();
            var preview = new Preview(Format.XLSX, "sheets");
            int sheetCount = workbook.getNumberOfSheets();
            boolean clipped = sheetCount > MAX_XLSX_SHEETS;
            for (int index = 0; index < Math.min(sheetCount, MAX_XLSX_SHEETS); index++) {
                var sheet = workbook.getSheetAt(index);
                text.add(sheet.getSheetName(), '\n');
                boolean showSheet = preview.open("{\"name\":" + JSON.writeValueAsString(sheet.getSheetName())
                    + ",\"rows\":[", Preview.END);
                int rowCount = sheet.getLastRowNum() + 1;
                boolean sheetClipped = rowCount > MAX_XLSX_ROWS;
                for (int rowIndex = 0; rowIndex < Math.min(rowCount, MAX_XLSX_ROWS); rowIndex++) {
                    var row = sheet.getRow(rowIndex);
                    int cellCount = row == null ? 0 : row.getLastCellNum();
                    sheetClipped |= cellCount > MAX_XLSX_COLUMNS;
                    boolean showRow = showSheet && preview.open("[", "]");
                    for (int col = 0; col < Math.min(cellCount, MAX_XLSX_COLUMNS); col++) {
                        String value = formatter.formatCellValue(row.getCell(col));
                        if (value.length() > MAX_XLSX_CELL_CHARS) {
                            value = prefix(value, MAX_XLSX_CELL_CHARS);
                            sheetClipped = true;
                        }
                        text.add(value, '\t');
                        if (showRow) {
                            preview.value(value);
                        }
                    }
                    text.add("", '\n');
                    if (showRow) {
                        preview.close();
                    }
                }
                if (showSheet) {
                    preview.close(sheetClipped || preview.full ? Preview.TRUNCATED_END : Preview.END);
                }
                clipped |= sheetClipped;
            }
            preview.truncated |= clipped;
            return new Parsed(Format.XLSX, text.value(), text.truncated || clipped, preview.finish());
        }
    }

    static int utf8Length(String value) {
        return value.getBytes(StandardCharsets.UTF_8).length;
    }

    static ApiException error(String code, int status) {
        return new ApiException(code, status, new ApiError(code, null, null).message());
    }

    private static String prefix(String value, int limit) {
        if (value.length() <= limit) {
            return value;
        }
        int end = limit;
        if (end > 0 && Character.isHighSurrogate(value.charAt(end - 1))) {
            end--;
        }
        return value.substring(0, end);
    }

    record Parsed(Format format, String text, boolean truncated, String previewJson) {
        String mediaType() {
            return format.mediaType;
        }
    }

    public record AssistantExtraction(String text, boolean truncated) { }

    enum Format {
        JPEG("image/jpeg", 0),
        PDF("application/pdf", 0),
        DOCX("application/vnd.openxmlformats-officedocument.wordprocessingml.document", 256 * 1024),
        XLSX("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 512 * 1024);

        final String mediaType;
        final int maxPreviewBytes;

        Format(String mediaType, int maxPreviewBytes) {
            this.mediaType = mediaType;
            this.maxPreviewBytes = maxPreviewBytes;
        }
    }

    private static final class TextBuffer extends Writer {
        private final StringBuilder text = new StringBuilder();
        private boolean truncated;

        void add(String value, char separator) {
            int available = Math.max(0, MAX_TEXT + 1 - text.length());
            text.append(value, 0, Math.min(value.length(), available));
            if (available > value.length()) {
                text.append(separator);
            }
            truncated |= available <= value.length();
        }

        @Override
        public void write(char[] chars, int offset, int length) {
            int remaining = Math.max(0, MAX_TEXT + 1 - text.length());
            text.append(chars, offset, Math.min(remaining, length));
            truncated |= text.length() > MAX_TEXT;
        }

        String value() {
            return prefix(text.toString(), MAX_TEXT);
        }

        @Override public void flush() {}
        @Override public void close() {}
    }

    /** Keeps the JSON valid by reserving every open array's closing bytes. */
    private static final class Preview {
        private static final String END = "],\"truncated\":false}";
        private static final String TRUNCATED_END = "],\"truncated\":true}";
        private final StringBuilder json;
        private final ArrayDeque<Array> arrays = new ArrayDeque<>();
        private int remaining;
        private boolean truncated;
        private boolean full;

        Preview(Format format, String key) {
            String start = "{\"kind\":\"" + format.name() + "\",\"" + key + "\":[";
            json = new StringBuilder(start);
            arrays.push(new Array(""));
            remaining = format.maxPreviewBytes - start.length() - END.length();
        }

        boolean open(String start, String end) {
            if (!append(start, end.length())) {
                return false;
            }
            arrays.push(new Array(end));
            return true;
        }

        void close() {
            json.append(arrays.pop().end);
        }

        void close(String end) {
            arrays.pop();
            json.append(end);
        }

        void value(String value) throws JsonProcessingException {
            value(value, "", "");
        }

        void value(String value, String start, String end) throws JsonProcessingException {
            if (full) {
                return;
            }
            int valueBudget = remaining - start.length() - end.length() - separatorLength();
            int high = Math.min(value.length(), Math.max(0, valueBudget));
            String fragment = JSON.writeValueAsString(prefix(value, high));
            if (high == value.length() && utf8Length(fragment) <= valueBudget) {
                append(start + fragment + end, 0);
                return;
            }
            int low = 0;
            while (low < high) {
                int mid = low + (high - low + 1) / 2;
                fragment = JSON.writeValueAsString(prefix(value, mid));
                if (utf8Length(fragment) <= valueBudget) {
                    low = mid;
                } else {
                    high = mid - 1;
                }
            }
            append(start + JSON.writeValueAsString(prefix(value, low)) + end, 0);
            truncated = true;
            full = true;
        }

        private int separatorLength() {
            return arrays.element().populated ? 1 : 0;
        }

        private boolean append(String chunk, int closingBytes) {
            if (full) {
                return false;
            }
            int length = utf8Length(chunk) + closingBytes + separatorLength();
            if (length > remaining) {
                truncated = true;
                full = true;
                return false;
            }
            if (separatorLength() == 1) {
                json.append(',');
            }
            arrays.element().populated = true;
            json.append(chunk);
            remaining -= length;
            return true;
        }

        String finish() {
            return json.append(truncated ? TRUNCATED_END : END).toString();
        }

        private static final class Array {
            private final String end;
            private boolean populated;

            private Array(String end) {
                this.end = end;
            }
        }
    }
}
