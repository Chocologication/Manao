package com.manao.poc4.team;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.manao.poc4.api.ApiError;
import com.manao.poc4.api.ApiException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayDeque;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import javax.imageio.ImageIO;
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

public final class DocumentParserSupport {
    static final int MAX_BYTES = 8 * 1024 * 1024;
    static final int MAX_TEXT = 60_000;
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
        } catch (Exception exception) {
            throw error("TEAM_MATERIAL_PARSE_FAILED", 422);
        } finally {
            release();
        }
    }

    public static AssistantExtraction parseAssistantSpreadsheet(String filename, byte[] bytes) {
        Parsed parsed = parse(filename, bytes);
        if (parsed.format() != Format.XLSX) {
            throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
        }
        return new AssistantExtraction(parsed.text(), parsed.truncated());
    }

    private static Format detect(String filename, byte[] bytes) {
        String lower = filename.toLowerCase(Locale.ROOT);
        int dot = lower.lastIndexOf('.');
        String extension = dot < 0 ? "" : lower.substring(dot + 1);
        Format format = switch (extension) {
            case "jpg", "jpeg" -> Format.JPEG;
            case "pdf" -> Format.PDF;
            case "docx" -> Format.DOCX;
            case "xlsx" -> Format.XLSX;
            default -> throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
        };
        boolean match = switch (format) {
            case JPEG -> bytes.length >= 3 && (bytes[0] & 255) == 255
                && (bytes[1] & 255) == 216 && (bytes[2] & 255) == 255;
            case PDF -> bytes.length >= 5 && new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-");
            case DOCX, XLSX -> bytes.length >= 2 && bytes[0] == 'P' && bytes[1] == 'K';
        };
        if (!match) {
            throw error("TEAM_MATERIAL_UNSUPPORTED", 422);
        }
        return format;
    }

    private static Parsed parseJpeg(byte[] bytes) throws IOException {
        try (var input = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) {
                throw new IOException("Missing JPEG reader");
            }
            var reader = readers.next();
            try {
                reader.setInput(input, true, true);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                if (width < 1 || height < 1 || width > 8192 || height > 8192 || (long) width * height > 16_000_000) {
                    throw new IOException("JPEG dimensions exceed limits");
                }
                var parameters = reader.getDefaultReadParam();
                parameters.setSourceSubsampling(8, 8, 0, 0);
                reader.addIIOReadWarningListener((source, warning) -> {
                    throw error("TEAM_MATERIAL_PARSE_FAILED", 422);
                });
                reader.read(0, parameters);
            } finally {
                reader.dispose();
            }
        }
        return new Parsed(Format.JPEG, "", false, null);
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
