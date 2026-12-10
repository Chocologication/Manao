package com.manao.poc4.ai.studio;

import static com.manao.poc4.ai.studio.StudioContracts.*;
import com.manao.poc4.team.DocumentParserSupport;
import com.manao.poc4.team.JdbcTeamMaterialBlobStore;
import com.manao.poc4.team.TeamMaterialBlobStore;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.springframework.jdbc.core.JdbcTemplate;

public final class StudioAttachments {
    public static final int MAX_BYTES = 8 * 1024 * 1024;
    private static final int MAX_TEXT = 60000;
    private final StudioStore store;
    private final JdbcTemplate jdbc;
    private final TeamMaterialBlobStore teamMaterialBlobs;
    private final org.springframework.transaction.support.TransactionTemplate tx;
    public StudioAttachments(StudioStore store, JdbcTemplate jdbc) {
        this(store, jdbc, new JdbcTeamMaterialBlobStore(jdbc));
    }
    public StudioAttachments(StudioStore store, JdbcTemplate jdbc, TeamMaterialBlobStore teamMaterialBlobs) {
        this.store = store; this.jdbc = jdbc;
        this.teamMaterialBlobs = teamMaterialBlobs;
        this.tx = new org.springframework.transaction.support.TransactionTemplate(new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource()));
    }
    public record Data(Attachment view, byte[] body, String text) { }
    private record AttachmentText(String id, String name, String mediaType, String text, boolean truncated) { }
    public Attachment upload(String owner, String project, Upload upload) {
        store.requireProject(owner, project);
        if (upload == null || upload.base64() == null || upload.base64().length() > MAX_BYTES * 4 / 3 + 8) throw StudioStore.invalid();
        String name = StudioStore.bounded(upload.name(), 255).replaceAll("[\\\\/\\p{Cntrl}]", "_");
        byte[] bytes;
        try { bytes = Base64.getDecoder().decode(upload.base64()); } catch (Exception ex) { throw StudioStore.invalid(); }
        if (bytes.length == 0 || bytes.length > MAX_BYTES) throw StudioStore.invalid();
        String type = detect(bytes, name); String text = ""; boolean parserTruncated = false;
        boolean officeParser = type.equals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        if (!officeParser && !DocumentParserSupport.tryAcquire()) throw new com.manao.poc4.api.ApiException("AI_BUSY", 429, "Attachment parsers are busy");
        try {
            if (type.startsWith("image/")) {
                validateImage(bytes, type);
            } else if (officeParser) {
                var extracted = DocumentParserSupport.parseAssistantSpreadsheet(name, bytes);
                text = extracted.text(); parserTruncated = extracted.truncated();
            } else if (type.equals("application/pdf")) {
                try (var pdf = Loader.loadPDF(bytes)) {
                    var stripper = new PDFTextStripper(); stripper.setEndPage(Math.min(100, pdf.getNumberOfPages()));
                    var writer = new java.io.Writer() {
                        final StringBuilder value = new StringBuilder();
                        @Override public void write(char[] chars, int offset, int length) { int remaining = MAX_TEXT + 1 - value.length(); if (remaining > 0) value.append(chars, offset, Math.min(remaining, length)); }
                        @Override public void flush() { }
                        @Override public void close() { }
                        @Override public String toString() { return value.toString(); }
                    };
                    stripper.writeText(pdf, writer); text = writer.toString();
                }
            } else if (type.contains("wordprocessingml")) {
                try (var document = new XWPFDocument(new ByteArrayInputStream(bytes))) {
                    StringBuilder value = new StringBuilder();
                    for (var paragraph : document.getParagraphs()) { if (value.length() > MAX_TEXT) break; value.append(paragraph.getText()).append('\n'); }
                    for (var table : document.getTables()) for (var row : table.getRows()) { if (value.length() > MAX_TEXT) break; for (var cell : row.getTableCells()) value.append(cell.getText()).append('\t'); value.append('\n'); }
                    text = value.toString();
                }
            } else if (type.equals("text/plain")) {
                text = StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString();
                if (text.indexOf('\0') >= 0) throw StudioStore.invalid();
            }
        } catch (com.manao.poc4.api.ApiException ex) {
            if ("TEAM_MATERIAL_PARSER_BUSY".equals(ex.code())) {
                throw new com.manao.poc4.api.ApiException("AI_BUSY", 429, "Attachment parsers are busy");
            }
            throw new com.manao.poc4.api.ApiException("VALIDATION_ERROR", 422, "Attachment could not be parsed; use a text PDF, DOCX, XLSX or UTF-8 file");
        } catch (Exception ex) { throw new com.manao.poc4.api.ApiException("VALIDATION_ERROR", 422, "Attachment could not be parsed; use a text PDF, DOCX, XLSX or UTF-8 file"); }
        finally { if (!officeParser) DocumentParserSupport.release(); }
        boolean truncated = parserTruncated || text.length() > MAX_TEXT;
        if (text.length() > MAX_TEXT) text = text.substring(0, MAX_TEXT);
        String extracted = text;
        return persist(owner, project, name, type, bytes, extracted, truncated, null);
    }

    public Attachment importFromTeamMaterial(String owner, String projectId, String materialId) {
        if (materialId == null || materialId.isBlank() || materialId.length() > 64) throw StudioStore.invalid();
        return tx.execute(status -> {
            List<TeamMaterialSource> rows = jdbc.query("""
                SELECT p.state AS project_state, p.team_id, t.state AS team_state, m.state AS member_state,
                       tm.id AS material_id, tm.filename, tm.media_type, tm.size_bytes, tm.extracted_text,
                       tm.extracted_truncated
                FROM project p
                LEFT JOIN team t ON t.id = p.team_id
                LEFT JOIN team_member m ON m.team_id = t.id AND m.user_id = p.owner_id
                LEFT JOIN team_material tm ON tm.team_id = t.id AND tm.id = ?
                WHERE p.id = ? AND p.owner_id = ?
                """, (rs, row) -> new TeamMaterialSource(rs.getString("project_state"), rs.getString("team_id"),
                    rs.getString("team_state"), rs.getString("member_state"), rs.getString("material_id"),
                    rs.getString("filename"), rs.getString("media_type"), rs.getLong("size_bytes"),
                    rs.getString("extracted_text"), rs.getBoolean("extracted_truncated")),
                materialId, projectId, owner);
            if (rows.isEmpty()) throw StudioStore.missing();
            TeamMaterialSource source = rows.get(0);
            if (!"READY".equals(source.projectState()) || source.teamId() == null || source.materialId() == null
                    || source.memberState() == null) throw StudioStore.missing();
            if ("DISBANDING".equals(source.teamState())) throw new com.manao.poc4.api.ApiException(
                "TEAM_DISBANDING", 409, "Team is disbanding");
            if ("REMOVING".equals(source.memberState())) throw new com.manao.poc4.api.ApiException(
                "TEAM_MEMBER_REMOVING", 409, "Team member is being removed");
            if (!"ACTIVE".equals(source.teamState()) || !"ACTIVE".equals(source.memberState())) throw StudioStore.missing();
            byte[] body = teamMaterialBlobs.load(source.materialId()).orElseThrow(StudioStore::missing);
            if (body.length == 0 || body.length > MAX_BYTES || body.length != source.sizeBytes()) throw StudioStore.missing();
            return persist(owner, projectId, source.filename(), source.mediaType(), body,
                source.extractedText(), source.truncated(), materialId);
        });
    }

    private Attachment persist(String owner, String project, String name, String type, byte[] bytes,
                               String extracted, boolean truncated, String sourceMaterialId) {
        String id = UUID.randomUUID().toString();
        tx.executeWithoutResult(status -> {
            jdbc.queryForObject("SELECT id FROM app_user WHERE id=? FOR UPDATE", String.class, owner);
            jdbc.update("DELETE a FROM assistant_attachment a WHERE a.owner_id=? AND a.created_at<? AND NOT EXISTS (SELECT 1 FROM assistant_turn t JOIN assistant_conversation c ON c.id=t.conversation_id WHERE c.project_id=a.project_id AND JSON_CONTAINS(JSON_EXTRACT(t.data_json,'$.attachmentIds'),JSON_QUOTE(a.id)))", owner, Timestamp.from(Instant.now().minus(7, java.time.temporal.ChronoUnit.DAYS)));
            Long stored = jdbc.queryForObject("SELECT COALESCE(SUM(OCTET_LENGTH(body)),0) FROM assistant_attachment WHERE owner_id=?", Long.class, owner);
            if (stored != null && stored + bytes.length > 128L * 1024 * 1024) throw new com.manao.poc4.api.ApiException("FILE_TOO_LARGE", 422, "Attachment storage limit reached");
            jdbc.update("INSERT INTO assistant_attachment(id,owner_id,project_id,filename,media_type,body,extracted_text,truncated,source_team_material_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                id, owner, project, name, type, bytes, extracted, truncated, sourceMaterialId, Timestamp.from(Instant.now()));
        });
        return new Attachment(id, name, type, bytes.length, truncated);
    }

    private record TeamMaterialSource(String projectState, String teamId, String teamState, String memberState,
                                      String materialId, String filename, String mediaType, long sizeBytes,
                                      String extractedText, boolean truncated) { }
    private static void validateImage(byte[] bytes, String type) throws java.io.IOException {
        int width, height;
        if (type.equals("image/webp")) {
            var input = java.nio.ByteBuffer.wrap(bytes).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            if (bytes.length < 30 || Integer.toUnsignedLong(input.getInt(4)) + 8 != bytes.length) throw StudioStore.invalid();
            String chunk = new String(bytes, 12, 4, StandardCharsets.US_ASCII);
            if (chunk.equals("VP8X")) { width = 1 + uint24(bytes, 24); height = 1 + uint24(bytes, 27); }
            else if (chunk.equals("VP8 ") && bytes[23] == (byte)0x9d && bytes[24] == 1 && bytes[25] == 0x2a) { width = input.getShort(26) & 0x3fff; height = input.getShort(28) & 0x3fff; }
            else if (chunk.equals("VP8L") && bytes[20] == 0x2f) { int bits = input.getInt(21); width = (bits & 0x3fff) + 1; height = ((bits >>> 14) & 0x3fff) + 1; }
            else throw StudioStore.invalid();
        } else {
            try (var input = javax.imageio.ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
                var readers = javax.imageio.ImageIO.getImageReaders(input);
                if (!readers.hasNext()) throw StudioStore.invalid();
                var reader = readers.next();
                try { reader.setInput(input, true, true); width = reader.getWidth(0); height = reader.getHeight(0); }
                finally { reader.dispose(); }
            }
        }
        if (width <= 0 || height <= 0 || width > 8192 || height > 8192 || (long)width * height > 16_000_000) throw StudioStore.invalid();
    }
    private static int uint24(byte[] bytes, int offset) { return (bytes[offset] & 255) | (bytes[offset + 1] & 255) << 8 | (bytes[offset + 2] & 255) << 16; }
    public Data get(String owner, String project, String id) {
        store.requireProject(owner, project);
        List<Data> rows = jdbc.query("SELECT * FROM assistant_attachment WHERE id=? AND owner_id=? AND project_id=?", (rs, i) ->
            new Data(new Attachment(rs.getString("id"), rs.getString("filename"), rs.getString("media_type"), rs.getBytes("body").length, rs.getBoolean("truncated")), rs.getBytes("body"), rs.getString("extracted_text")), id, owner, project);
        if (rows.isEmpty()) throw StudioStore.missing(); return rows.get(0);
    }
    public com.fasterxml.jackson.databind.JsonNode readExtractedText(String owner, String project, String attachmentId,
                                                                      int offset, int limit) {
        if (attachmentId == null || attachmentId.isBlank() || attachmentId.length() > 64
                || offset < 0 || limit < 1 || limit > 16000) throw StudioStore.invalid();
        store.requireProject(owner, project);
        List<AttachmentText> rows = jdbc.query(
            "SELECT id, filename, media_type, extracted_text, truncated FROM assistant_attachment WHERE id=? AND owner_id=? AND project_id=?",
            (rs, i) -> new AttachmentText(rs.getString("id"), rs.getString("filename"), rs.getString("media_type"),
                rs.getString("extracted_text"), rs.getBoolean("truncated")), attachmentId, owner, project);
        if (rows.isEmpty()) throw StudioStore.missing();
        AttachmentText attachment = rows.get(0);
        String text = attachment.text() == null ? "" : attachment.text();
        int start = Math.min(offset, text.length());
        int end = Math.min(text.length(), start + limit);
        return StudioStore.JSON.createObjectNode()
            .put("attachmentId", attachment.id())
            .put("name", attachment.name())
            .put("mediaType", attachment.mediaType())
            .put("totalChars", text.length())
            .put("offset", offset)
            .put("limit", limit)
            .put("content", text.substring(start, end))
            .put("hasMore", end < text.length())
            .put("truncated", attachment.truncated());
    }
    public static String detect(byte[] bytes, String name) {
        if (bytes.length > 8 && bytes[0] == (byte) 0x89 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G') return "image/png";
        if (bytes.length > 3 && bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff) return "image/jpeg";
        if (bytes.length > 12 && new String(bytes, 0, 4, StandardCharsets.US_ASCII).equals("RIFF") && new String(bytes, 8, 4, StandardCharsets.US_ASCII).equals("WEBP")) return "image/webp";
        if (bytes.length > 5 && new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-")) return "application/pdf";
        if (name.toLowerCase(java.util.Locale.ROOT).endsWith(".docx") && bytes.length > 2 && bytes[0] == 'P' && bytes[1] == 'K') return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        if (name.toLowerCase(java.util.Locale.ROOT).endsWith(".xlsx") && bytes.length > 2 && bytes[0] == 'P' && bytes[1] == 'K') return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        if (name.matches("(?i).+\\.(txt|md|java|py|ts|tsx|js|jsx|json|xml|yml|yaml|csv|log|html|css|sql)$")) return "text/plain";
        throw new com.manao.poc4.api.ApiException("VALIDATION_ERROR", 422, "Use PNG, JPEG, WebP, PDF, DOCX, XLSX or UTF-8 text");
    }
}
