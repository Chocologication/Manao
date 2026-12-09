package com.manao.poc4.team;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.manao.poc4.api.ApiException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Random;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import javax.imageio.ImageIO;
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
        assertRejected("oversize.jpg", jpeg(4001, 4000), "TEAM_MATERIAL_PARSE_FAILED");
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
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_BYTE_GRAY), "jpeg", output);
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
