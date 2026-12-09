package com.manao.poc4.api;

import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;

@RestControllerAdvice
public final class GlobalExceptionHandler {
    private static final Logger LOG = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    ResponseEntity<ApiError> attachmentTooLarge(HttpServletRequest request) {
        if (isTeamMaterialUpload(request)) {
            return materialUploadError("TEAM_MATERIAL_TOO_LARGE", "Team material exceeds the 8 MiB file size limit");
        }
        return response(413, "AI_ATTACHMENT_TOO_LARGE", "Image exceeds 10000000 bytes");
    }

    @ExceptionHandler(MultipartException.class)
    ResponseEntity<ApiError> malformedMultipart(MultipartException exception, HttpServletRequest request) {
        if (isTeamMaterialUpload(request)) {
            return materialUploadError("VALIDATION_ERROR", "Request validation failed");
        }
        return internal(exception);
    }

    private static boolean isTeamMaterialUpload(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return "POST".equals(request.getMethod()) && path.matches("/api/v1/teams/[^/]+/materials");
    }

    private static ResponseEntity<ApiError> materialUploadError(String code, String message) {
        return ResponseEntity.unprocessableEntity().cacheControl(CacheControl.noStore())
            .body(new ApiError(code, message, UUID.randomUUID().toString()));
    }

    @ExceptionHandler(ApiException.class)
    ResponseEntity<ApiError> api(ApiException exception, HttpServletRequest request) {
        return response(exception.status(), exception.code(), exception.getMessage());
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class,
        IllegalArgumentException.class})
    ResponseEntity<ApiError> validation(Exception exception) {
        return response(422, "VALIDATION_ERROR", "Request validation failed");
    }

    @ExceptionHandler(AccessDeniedException.class)
    ResponseEntity<ApiError> forbidden() {
        return response(403, "FORBIDDEN", "Access denied");
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ApiError> internal(Exception exception) {
        // No stack trace (existing safety trade-off), but the message makes failures like
        // "the build cleanup was not confirmed" visible in the logs.
        LOG.error("unhandled {}: {}", exception.getClass().getName(), exception.getMessage());
        return response(500, "INTERNAL_ERROR", "Request failed");
    }

    private ResponseEntity<ApiError> response(int status, String code, String message) {
        return ResponseEntity.status(HttpStatus.valueOf(status))
            .body(new ApiError(code, message, UUID.randomUUID().toString()));
    }
}
