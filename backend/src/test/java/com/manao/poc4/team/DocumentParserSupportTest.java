package com.manao.poc4.team;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.manao.poc4.api.ApiException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Random;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.Test;

class DocumentParserSupportTest {
    @Test
    void readsFourRealFormatsAndRejectsDisguisedFiles() throws Exception {
        byte[] jpeg = jpeg(2, 2);
        byte[] pdf = pdf(1);
        byte[] docx = docx("A paragraph");
        byte[] xlsx = workbook(1, 1, 1);
        assertThat(DocumentParserSupport.parse("image.JPEG", jpeg).mediaType()).isEqualTo("image/jpeg");
        assertThat(DocumentParserSupport.parse("sample.pdf", pdf).previewJson()).isNull();
        assertThat(DocumentParserSupport.parse("sample.docx", docx).text()).contains("A paragraph");
        assertThat(DocumentParserSupport.parse("sample.xlsx", xlsx).previewJson()).contains("Sheet");

        var zip = new ByteArrayOutputStream();
        try (var archive = new ZipOutputStream(zip)) {
            archive.putNextEntry(new ZipEntry("text.txt"));
            archive.write(65);
        }
        assertRejected("pretend.docx", zip.toByteArray(), "TEAM_MATERIAL_UNSUPPORTED");
        assertRejected("pretend.xlsx", zip.toByteArray(), "TEAM_MATERIAL_UNSUPPORTED");
        assertRejected("pretend.xlsx", docx, "TEAM_MATERIAL_UNSUPPORTED");
        assertRejected("pretend.docx", xlsx, "TEAM_MATERIAL_UNSUPPORTED");
        assertRejected("pretend.jpg", pdf, "TEAM_MATERIAL_UNSUPPORTED");
        assertRejected("broken.pdf", "%PDF-bad".getBytes(StandardCharsets.US_ASCII),
            "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("oversize.jpg", syntheticJpeg(0xC0, 8001, 8000, 3, true, true), "TEAM_MATERIAL_PARSE_FAILED");
    }

    @Test
    void acceptsRealWorldJpegVariantsAndRejectsCorruptOrDisguisedJpegs() throws Exception {
        byte[] rgb = jpeg(120, 80, BufferedImage.TYPE_INT_RGB, false);
        byte[] gray = jpeg(120, 80, BufferedImage.TYPE_BYTE_GRAY, false);
        byte[] progressive = jpeg(120, 80, BufferedImage.TYPE_INT_RGB, true);

        assertThat(DocumentParserSupport.parse("photo.jpg", rgb).mediaType()).isEqualTo("image/jpeg");
        assertThat(DocumentParserSupport.parse("photo.jpeg", gray).mediaType()).isEqualTo("image/jpeg");
        assertThat(DocumentParserSupport.parse("progressive.JPG", progressive).mediaType()).isEqualTo("image/jpeg");

        // EXIF APP1 (including embedded thumbnail SOI/EOI), invalid ICC APP2, truncated multi-chunk ICC APP2
        byte[] exifPayload = new byte[]{
            'E', 'x', 'i', 'f', 0, 0, (byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0, 2, (byte) 0xFF, (byte) 0xD9
        };
        assertThat(DocumentParserSupport.parse("camera.jpg", injectSegmentAfterSoi(rgb, 0xE1, exifPayload)).mediaType())
            .isEqualTo("image/jpeg");
        assertThat(DocumentParserSupport.parse("bad-icc.jpg",
            injectSegmentAfterSoi(rgb, 0xE2, "ICC_PROFILE\0\1\1INVALID_ICC".getBytes(StandardCharsets.ISO_8859_1)))
            .mediaType()).isEqualTo("image/jpeg");
        assertThat(DocumentParserSupport.parse("truncated-icc.jpeg",
            injectSegmentAfterSoi(rgb, 0xE2, "ICC_PROFILE\0\1\2PARTIAL_CHUNK".getBytes(StandardCharsets.ISO_8859_1)))
            .mediaType()).isEqualTo("image/jpeg");

        // Adobe APP14 RGB (transform=0) and 4-channel CMYK/YCCK JPEG
        byte[] adobeRgb = injectSegmentAfterSoi(rgb, 0xEE, new byte[]{'A', 'd', 'o', 'b', 'e', 0, 100, 0, 0, 0, 0, 0});
        assertThat(DocumentParserSupport.parse("adobe-rgb.jpg", adobeRgb).mediaType()).isEqualTo("image/jpeg");
        byte[] cmyk = injectSegmentAfterSoi(syntheticJpeg(0xC0, 2000, 1500, 4, true, true), 0xEE,
            new byte[]{'A', 'd', 'o', 'b', 'e', 0, 100, 0, 0, 0, 0, 2});
        assertThat(DocumentParserSupport.parse("cmyk.jpeg", cmyk).mediaType()).isEqualTo("image/jpeg");

        // Missing EOI marker and extraneous bytes before SOS (benign warnings browsers tolerate)
        byte[] missingEoi = Arrays.copyOf(rgb, rgb.length - 2);
        assertThat(DocumentParserSupport.parse("missing-eoi.jpg", missingEoi).mediaType()).isEqualTo("image/jpeg");
        assertThat(DocumentParserSupport.parse("extra-bytes.jpg", injectBytesBeforeSos(rgb, new byte[]{0, 1, 2}))
            .mediaType()).isEqualTo("image/jpeg");

        // High-resolution real-world images (25.6 MP wallpaper & 48 MP phone photo within 64 MP / 16384 px)
        assertThat(DocumentParserSupport.parse("wallpaper-6400x4000.jpg", jpeg(6400, 4000)).mediaType())
            .isEqualTo("image/jpeg");
        assertThat(DocumentParserSupport.parse("phone-48mp.jpeg",
            syntheticJpeg(0xC0, 8000, 6000, 3, true, true)).mediaType()).isEqualTo("image/jpeg");
        assertThat(DocumentParserSupport.parse("long-screenshot.jpg",
            syntheticJpeg(0xC2, 1080, 12000, 3, true, true)).mediaType()).isEqualTo("image/jpeg");

        // Disguised non-JPEG magic bytes renamed to .jpg/.jpeg -> TEAM_MATERIAL_UNSUPPORTED
        byte[] pngMagic = new byte[]{(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 0, 0, 0, 0};
        byte[] webpMagic = "RIFF\0\0\0\0WEBPVP8 ".getBytes(StandardCharsets.US_ASCII);
        assertRejected("renamed-png.jpg", pngMagic, "TEAM_MATERIAL_UNSUPPORTED");
        assertRejected("renamed-webp.jpeg", webpMagic, "TEAM_MATERIAL_UNSUPPORTED");

        // Corrupt / bomb JPEGs -> TEAM_MATERIAL_PARSE_FAILED
        assertRejected("no-sof.jpg", new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0, 2, (byte) 0xFF, (byte) 0xD9},
            "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("no-sos.jpg", syntheticJpeg(0xC0, 100, 100, 3, false, false), "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("empty-scan.jpg", syntheticJpeg(0xC0, 100, 100, 3, true, false), "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("zero-width.jpg", syntheticJpeg(0xC0, 0, 100, 3, true, true), "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("zero-height.jpg", syntheticJpeg(0xC0, 100, 0, 3, true, true), "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("bad-components.jpg", syntheticJpeg(0xC0, 100, 100, 2, true, true), "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("too-wide.jpg", syntheticJpeg(0xC0, 16385, 100, 3, true, true), "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("too-tall.jpg", syntheticJpeg(0xC0, 100, 16385, 3, true, true), "TEAM_MATERIAL_PARSE_FAILED");
        assertRejected("too-many-pixels.jpg", syntheticJpeg(0xC0, 8001, 8000, 3, true, true), "TEAM_MATERIAL_PARSE_FAILED");
    }

    @Test
    void capsTextPagesAndUtf8PreviewBytes() throws Exception {
        assertThat(DocumentParserSupport.parse("pages.pdf", pdf(101)).truncated()).isTrue();
        var doc = DocumentParserSupport.parse("long.docx", docx(cjk(100_000, new Random(1))));
        assertTruncated(doc, 256 * 1024);
        assertThat(doc.text()).hasSize(60_000);
        var sheet = DocumentParserSupport.parse("long.xlsx", workbook(1, 10, 50));
        assertTruncated(sheet, 512 * 1024);
        assertThat(sheet.text()).hasSize(60_000);
    }

    @Test
    void sharesTwoParserPermitsAndReturnsBusyWithoutWaiting() {
        assertThat(DocumentParserSupport.tryAcquire()).isTrue();
        try {
            assertThat(DocumentParserSupport.tryAcquire()).isTrue();
            try {
                assertRejected("valid.pdf", "%PDF-test".getBytes(StandardCharsets.US_ASCII),
                    "TEAM_MATERIAL_PARSER_BUSY");
            } finally {
                DocumentParserSupport.release();
            }
        } finally {
            DocumentParserSupport.release();
        }
    }

    private static void assertTruncated(DocumentParserSupport.Parsed parsed, int byteLimit) throws Exception {
        assertThat(parsed.truncated()).isTrue();
        assertThat(parsed.previewJson().getBytes(StandardCharsets.UTF_8).length).isLessThanOrEqualTo(byteLimit);
        assertThat(new ObjectMapper().readTree(parsed.previewJson()).path("truncated").booleanValue()).isTrue();
    }

    private static void assertRejected(String name, byte[] bytes, String code) {
        assertThatThrownBy(() -> DocumentParserSupport.parse(name, bytes))
            .isInstanceOfSatisfying(ApiException.class, exception -> assertThat(exception.code()).isEqualTo(code));
    }

    static byte[] jpeg(int width, int height) throws Exception {
        return jpeg(width, height, BufferedImage.TYPE_BYTE_GRAY, false);
    }

    private static byte[] jpeg(int width, int height, int imageType, boolean progressive) throws Exception {
        var output = new ByteArrayOutputStream();
        var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        var param = writer.getDefaultWriteParam();
        if (progressive) {
            param.setProgressiveMode(ImageWriteParam.MODE_DEFAULT);
        }
        try (var ios = ImageIO.createImageOutputStream(output)) {
            writer.setOutput(ios);
            writer.write(null, new IIOImage(new BufferedImage(width, height, imageType), null, null), param);
        } finally {
            writer.dispose();
        }
        return output.toByteArray();
    }

    private static byte[] injectSegmentAfterSoi(byte[] jpeg, int markerByte, byte[] payload) {
        var output = new ByteArrayOutputStream();
        output.write(jpeg, 0, 2);
        output.write(0xFF);
        output.write(markerByte);
        int length = payload.length + 2;
        output.write((length >>> 8) & 0xFF);
        output.write(length & 0xFF);
        output.write(payload, 0, payload.length);
        output.write(jpeg, 2, jpeg.length - 2);
        return output.toByteArray();
    }

    private static byte[] injectBytesBeforeSos(byte[] jpeg, byte[] extra) {
        for (int i = 2; i < jpeg.length - 1; i++) {
            if ((jpeg[i] & 0xFF) == 0xFF && (jpeg[i + 1] & 0xFF) == 0xDA) {
                var output = new ByteArrayOutputStream();
                output.write(jpeg, 0, i);
                output.write(extra, 0, extra.length);
                output.write(jpeg, i, jpeg.length - i);
                return output.toByteArray();
            }
        }
        throw new IllegalStateException("SOS marker not found");
    }

    private static byte[] syntheticJpeg(int sofMarker, int width, int height, int components,
                                        boolean includeSos, boolean includeScanData) {
        var output = new ByteArrayOutputStream();
        output.write(0xFF);
        output.write(0xD8);
        // SOF segment
        output.write(0xFF);
        output.write(sofMarker);
        int sofLength = 8 + 3 * components;
        output.write((sofLength >>> 8) & 0xFF);
        output.write(sofLength & 0xFF);
        output.write(8); // 8-bit precision
        output.write((height >>> 8) & 0xFF);
        output.write(height & 0xFF);
        output.write((width >>> 8) & 0xFF);
        output.write(width & 0xFF);
        output.write(components);
        for (int i = 0; i < components; i++) {
            output.write(i + 1); // component id
            output.write(0x11);  // 1x1 sampling
            output.write(0);     // quantization table 0
        }
        if (includeSos) {
            output.write(0xFF);
            output.write(0xDA);
            int sosLength = 6 + 2 * components;
            output.write((sosLength >>> 8) & 0xFF);
            output.write(sosLength & 0xFF);
            output.write(components);
            for (int i = 0; i < components; i++) {
                output.write(i + 1);
                output.write(0x00);
            }
            output.write(0);    // Ss
            output.write(63);   // Se
            output.write(0);    // Ah/Al
            if (includeScanData) {
                output.write(0x00);
                output.write(0xFF);
                output.write(0xD9);
            }
        } else {
            output.write(0xFF);
            output.write(0xD9);
        }
        return output.toByteArray();
    }

    private static byte[] pdf(int pages) throws Exception {
        var output = new ByteArrayOutputStream();
        try (var document = new PDDocument()) {
            for (int i = 0; i < pages; i++) {
                document.addPage(new PDPage());
            }
            document.save(output);
        }
        return output.toByteArray();
    }

    private static byte[] docx(String text) throws Exception {
        var output = new ByteArrayOutputStream();
        try (var document = new XWPFDocument()) {
            document.createParagraph().createRun().setText(text);
            document.write(output);
        }
        return output.toByteArray();
    }

    private static byte[] workbook(int sheets, int rows, int columns) throws Exception {
        var output = new ByteArrayOutputStream();
        var random = new Random(1);
        try (var workbook = new XSSFWorkbook()) {
            for (int i = 0; i < sheets; i++) {
                var sheet = workbook.createSheet("Sheet " + i);
                for (int j = 0; j < rows; j++) {
                    var row = sheet.createRow(j);
                    for (int k = 0; k < columns; k++) {
                        row.createCell(k).setCellValue(cjk(500, random));
                    }
                }
            }
            workbook.write(output);
        }
        return output.toByteArray();
    }

    private static String cjk(int count, Random random) {
        var text = new StringBuilder(count);
        for (int i = 0; i < count; i++) {
            text.append((char) (0x4e00 + random.nextInt(5000)));
        }
        return text.toString();
    }
}
