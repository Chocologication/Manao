package com.manao.poc4.team;

import com.fasterxml.jackson.databind.JsonNode;
import com.manao.poc4.api.ApiError;
import com.manao.poc4.api.ApiException;
import com.manao.poc4.config.SecurityConfig;
import com.manao.poc4.team.TeamContracts.TeamMaterialView;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import org.springframework.context.annotation.Conditional;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@Conditional(SecurityConfig.BackendAuthCondition.class)
@RequestMapping("/api/v1/teams")
public final class TeamMaterialController {
    private static final MediaType MATERIAL_PREVIEW_MEDIA_TYPE =
        MediaType.parseMediaType("application/vnd.manao.material-preview");

    private final TeamMaterialService materials;

    public TeamMaterialController(TeamMaterialService materials) {
        this.materials = materials;
    }

    @PostMapping(value = "/{teamId}/materials", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<TeamMaterialView> upload(Authentication authentication, @PathVariable String teamId,
                                                   @RequestParam(required = false) String teamTaskId,
                                                   @RequestParam(name = "file", required = false) MultipartFile file) {
        String captainId = authentication.getName();
        if (file == null) {
            materials.requireUploadAccess(captainId, teamId);
            throw DocumentParserSupport.error("VALIDATION_ERROR", 422);
        }
        var material = materials.upload(captainId, teamId, teamTaskId, file.getOriginalFilename(),
            file.getSize(), file::getInputStream);
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(material);
    }

    @GetMapping("/{teamId}/materials")
    public ResponseEntity<List<TeamMaterialView>> list(Authentication authentication, @PathVariable String teamId,
                                                       @RequestParam(required = false) String taskId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(materials.list(authentication.getName(), teamId, taskId));
    }

    @GetMapping("/{teamId}/materials/{materialId}/download")
    public ResponseEntity<byte[]> download(Authentication authentication, @PathVariable String teamId,
                                           @PathVariable String materialId) {
        var download = materials.download(authentication.getName(), teamId, materialId);
        var disposition = ContentDisposition.attachment().filename(download.filename(), StandardCharsets.UTF_8).build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header("X-Content-Type-Options", "nosniff")
            .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
            .contentType(MediaType.parseMediaType(download.mediaType()))
            .contentLength(download.body().length)
            .body(download.body());
    }

    @GetMapping("/{teamId}/materials/{materialId}/preview")
    public ResponseEntity<JsonNode> preview(Authentication authentication, @PathVariable String teamId,
                                            @PathVariable String materialId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header("X-Content-Type-Options", "nosniff")
            .contentType(MediaType.APPLICATION_JSON)
            .body(materials.preview(authentication.getName(), teamId, materialId));
    }

    @GetMapping("/{teamId}/materials/{materialId}/preview-content")
    public ResponseEntity<byte[]> previewContent(Authentication authentication, @PathVariable String teamId,
                                                 @PathVariable String materialId) {
        var download = materials.download(authentication.getName(), teamId, materialId);
        if (!isBinaryPreviewFormat(download.filename())) {
            throw DocumentParserSupport.error("TEAM_MATERIAL_PREVIEW_UNSUPPORTED", 422);
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header("X-Content-Type-Options", "nosniff")
            .contentType(MATERIAL_PREVIEW_MEDIA_TYPE)
            .contentLength(download.body().length)
            .body(download.body());
    }

    private static boolean isBinaryPreviewFormat(String filename) {
        String lower = filename.toLowerCase(Locale.ROOT);
        return lower.endsWith(".pdf") || lower.endsWith(".jpg") || lower.endsWith(".jpeg");
    }

    @DeleteMapping("/{teamId}/materials/{materialId}")
    public ResponseEntity<Void> delete(Authentication authentication, @PathVariable String teamId,
                                       @PathVariable String materialId) {
        materials.delete(authentication.getName(), teamId, materialId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(ApiException.class)
    ResponseEntity<ApiError> materialError(ApiException exception) {
        return ResponseEntity.status(exception.status()).cacheControl(CacheControl.noStore())
            .body(new ApiError(exception.code(), exception.getMessage(), null));
    }
}
