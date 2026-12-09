package com.manao.poc4.api;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** The only error fields exposed to the browser. */
public record ApiError(String code, String message, String traceId) {
    private static final Set<String> CODES = Set.of(
        "UNAUTHENTICATED", "FORBIDDEN", "PROJECT_LIMIT_REACHED", "VALIDATION_ERROR", "INTERNAL_ERROR",
        "INVALID_PATH", "FILE_TOO_LARGE", "BINARY_FILE", "PROJECT_LOCKED", "WORKSPACE_REVISION_CONFLICT",
        "RUN_SHARE_NOT_TERMINAL", "RUN_SHARE_PREVIEW_CHANGED", "RUN_SHARE_ALREADY_ACTIVE", "RUN_SHARE_REQUEST_MISMATCH",
        "RUN_SHARE_EXPIRED", "RUN_SHARE_REVOKED", "RUN_SHARE_NOT_FOUND",
        "ENTRY_ALREADY_EXISTS", "ENTRY_NOT_FOUND", "DIRECTORY_NOT_EMPTY", "RUN_ALREADY_ACTIVE",
        "RUN_STATE_CONFLICT", "RUN_NOT_FOUND", "LOG_TICKET_NOT_AVAILABLE", "TERMINAL_NOT_AVAILABLE",
        "TERMINAL_SESSION_ALREADY_ACTIVE", "TERMINAL_TICKET_NOT_AVAILABLE",
        "PROJECT_CREATING", "PROJECT_BUSY", "CLEANUP_INCOMPLETE", "PROJECT_CLEANUP_INCOMPLETE",
        "WORKSPACE_RECONCILIATION_REQUIRED",
        "PUBLIC_PORT_RESERVED", "PUBLIC_PORT_IN_USE", "PUBLIC_PORT_PREFLIGHT_UNAVAILABLE",
        "CREATE_REQUEST_MISMATCH", "DEPENDENCY_NOT_READY", "NODE_RUNTIME_NOT_CONFIGURED",
        "PYTHON_DEPENDENCY_UNSUPPORTED", "PYTHON_DEPENDENCY_NO_WHEEL",
        "PYTHON_DEPENDENCY_PROTOCOL_UNSUPPORTED",
        "PYTHON_DEPENDENCY_RESOLUTION_FAILED", "PYTHON_DEPENDENCY_TIMEOUT",
        "DEPENDENCY_REQUEST_MISMATCH",
        "AI_TASK_ACTIVE", "AI_TASK_STARTING", "AI_TASK_MISMATCH", "AI_TASK_NOT_FOUND", "AI_TASK_NOT_ACTIVE",
        "AI_CALL_MISMATCH", "AI_CALL_UNSETTLED", "AI_CALL_NEEDS_ATTENTION", "AI_CALL_NOT_FOUND",
        "AI_RESULT_TOO_LARGE",
        "AI_PROGRESS_MISMATCH", "AI_PROGRESS_TOO_LARGE",
        "AI_EPOCH_MISMATCH", "AI_INSTANCE_MISMATCH",
        "AI_REQUEST_TOO_LARGE", "AI_PROJECT_NOT_ENABLED",
        "AI_CONVERSATION_NOT_FOUND", "AI_CONTEXT_CONFLICT", "AI_CONTEXT_UNAVAILABLE",
        "AI_CONTEXT_COMPACTION_FAILED", "AI_CONTEXT_BUSY",
        "AI_WORKER_NOT_CONFIGURED", "AI_WORKER_CONFLICT", "AI_WORKER_UNREACHABLE",
        "AI_WORKER_BAD_RESPONSE", "AI_WORKER_ERROR",
        "AI_CREDENTIALS_UNAVAILABLE", "AI_VISION_UNSUPPORTED",
        "AI_APPLY_MISMATCH", "AI_APPLY_INTERRUPTED", "AI_APPLY_CONFLICT", "AI_BUSY",
        "AI_MODEL_REJECTED", "AI_MODEL_DISCONNECTED", "AI_MODEL_INCOMPLETE", "AI_MODEL_UNAVAILABLE", "AI_MODEL_PROTOCOL",
        "AI_READ_ONLY", "AI_STOPPED", "AI_TOOL_BUDGET", "AI_REVIEW_ISOLATED", "WORKSPACE_CONFLICT", "PATH_FORBIDDEN",
        "AI_ATTACHMENT_TOO_LARGE", "AI_ATTACHMENT_EXPIRED", "AI_ATTACHMENT_UNAVAILABLE",
        "AI_ATTACHMENT_NOT_FOUND", "AI_ATTACHMENT_CONFLICT", "AI_IMAGE_INPUT_DISABLED",
        "CAPTCHA_INVALID", "EMAIL_CODE_INVALID", "AUTH_RATE_LIMITED", "USERNAME_TAKEN", "EMAIL_TAKEN",
        "REGISTRATION_CLOSED", "MAIL_NOT_CONFIGURED", "MAIL_SEND_FAILED", "CURRENT_PASSWORD_INVALID",
        "TEAM_NOT_FOUND", "TEAM_DISBANDING", "TEAM_LIMIT_REACHED", "TEAM_MEMBER_LIMIT_REACHED",
        "TEAM_INVITEE_NOT_FOUND", "TEAM_ALREADY_MEMBER", "TEAM_MEMBER_REMOVING",
        "TEAM_INVITATION_ALREADY_PENDING", "TEAM_INVITATION_NOT_FOUND", "TEAM_INVITATION_NOT_PENDING",
        "TEAM_CAPTAIN_CANNOT_LEAVE", "TEAM_TASK_NOT_FOUND", "TEAM_TEMPLATE_LOCKED",
        "TEAM_TASK_PROJECT_ALREADY_EXISTS", "TEAM_PROJECT_LIMIT_REACHED", "PROJECT_NAME_TAKEN",
        "TEAM_MATERIAL_NOT_FOUND", "TEAM_MATERIAL_UNSUPPORTED", "TEAM_MATERIAL_TOO_LARGE",
        "TEAM_MATERIAL_QUOTA_EXCEEDED", "TEAM_MATERIAL_PARSE_FAILED", "TEAM_MATERIAL_PARSER_BUSY",
        "TEAM_MATERIAL_PREVIEW_UNSUPPORTED");

    public ApiError {
        if (!CODES.contains(code)) code = "INTERNAL_ERROR";
        message = safeMessage(code);
        traceId = UUID.randomUUID().toString();
    }

    public Map<String, Object> toMap() {
        return Map.of("code", code, "message", message, "traceId", traceId);
    }

    private static String safeMessage(String code) {
        return switch (code) {
            case "UNAUTHENTICATED" -> "Authentication required";
            case "FORBIDDEN" -> "Access denied";
            case "RUN_SHARE_NOT_TERMINAL" -> "Only terminal runs can be shared";
            case "RUN_SHARE_PREVIEW_CHANGED" -> "Run share preview changed";
            case "RUN_SHARE_ALREADY_ACTIVE" -> "An active run share already exists";
            case "RUN_SHARE_REQUEST_MISMATCH" -> "Run share request does not match the original request";
            case "RUN_SHARE_EXPIRED" -> "Run share has expired";
            case "RUN_SHARE_REVOKED" -> "Run share has been revoked";
            case "RUN_SHARE_NOT_FOUND" -> "Run share not found";
            case "PROJECT_LIMIT_REACHED" -> "Project limit reached";
            case "VALIDATION_ERROR" -> "Request validation failed";
            case "ENTRY_NOT_FOUND" -> "Project not found";
            case "RUN_ALREADY_ACTIVE" -> "A run is already active";
            case "PROJECT_LOCKED" -> "Project is locked";
            case "WORKSPACE_RECONCILIATION_REQUIRED" ->
                "Workspace needs reconciliation; the operation result is not confirmed";
            case "PROJECT_CREATING" -> "Project is still being created";
            case "PROJECT_BUSY" -> "Project is busy";
            case "CLEANUP_INCOMPLETE", "PROJECT_CLEANUP_INCOMPLETE" -> "Project cleanup is incomplete";
            case "PUBLIC_PORT_RESERVED" -> "Public port is reserved. Choose another port.";
            case "PUBLIC_PORT_IN_USE" -> "Public port is already in use. Choose another port.";
            case "PUBLIC_PORT_PREFLIGHT_UNAVAILABLE" ->
                "Public port availability cannot be verified right now. Try again later.";
            case "CREATE_REQUEST_MISMATCH" -> "Creation request does not match the original request";
            case "DEPENDENCY_NOT_READY" -> "Selected dependencies are not ready yet. Try again once they are ready.";
            case "NODE_RUNTIME_NOT_CONFIGURED" -> "Node.js runtime is not configured";
            case "PYTHON_DEPENDENCY_UNSUPPORTED" ->
                "Dependency changes are not supported for this project or package";
            case "PYTHON_DEPENDENCY_PROTOCOL_UNSUPPORTED" -> "Workspace dependency protocol is not supported";
            case "PYTHON_DEPENDENCY_NO_WHEEL" ->
                "No compatible wheel is available for the requested package or version.";
            case "PYTHON_DEPENDENCY_RESOLUTION_FAILED" -> "Dependency resolution failed";
            case "PYTHON_DEPENDENCY_TIMEOUT" -> "Dependency resolution timed out. Try again later.";
            case "DEPENDENCY_REQUEST_MISMATCH" -> "This operation id was already used for a different request";
            case "AI_TASK_ACTIVE" -> "An AI task owns this project's writes";
            case "AI_TASK_STARTING" -> "Task is starting; try pausing shortly";
            case "AI_TASK_MISMATCH" -> "This task id was already used for a different request";
            case "AI_TASK_NOT_FOUND" -> "Task not found";
            case "AI_TASK_NOT_ACTIVE" -> "Task is not active";
            case "AI_CALL_MISMATCH" -> "This tool call id was already used for a different request";
            case "AI_CALL_UNSETTLED" -> "An earlier tool call has not settled; resolve it before writing";
            case "AI_CALL_NEEDS_ATTENTION" -> "The call outcome is unknown; it needs attention before further writes";
            case "AI_CALL_NOT_FOUND" -> "Call not found";
            case "AI_RESULT_TOO_LARGE" -> "The tool result does not fit the bounded size";
            case "AI_PROGRESS_MISMATCH" -> "This progress seq was already used for a different payload";
            case "AI_PROGRESS_TOO_LARGE" -> "The progress item exceeds the bounded size";
            case "AI_EPOCH_MISMATCH" -> "The worker epoch does not match the task";
            case "AI_INSTANCE_MISMATCH" -> "The task is bound to another worker instance";
            case "AI_REQUEST_TOO_LARGE" -> "The request body exceeds the bounded size";
            case "AI_CONVERSATION_NOT_FOUND" -> "Conversation not found";
            case "AI_CONTEXT_CONFLICT" -> "Conversation context changed";
            case "AI_CONTEXT_UNAVAILABLE" -> "Conversation context is unavailable";
            case "AI_CONTEXT_COMPACTION_FAILED" -> "Conversation compaction failed";
            case "AI_CONTEXT_BUSY" -> "Conversation context is busy";
            case "AI_PROJECT_NOT_ENABLED" -> "Project not found";
            case "AI_WORKER_NOT_CONFIGURED" -> "The worker has no model configuration";
            case "AI_WORKER_CONFLICT" -> "The worker refused the request as a conflict";
            case "AI_WORKER_UNREACHABLE" -> "The worker could not be reached";
            case "AI_WORKER_BAD_RESPONSE" -> "The worker answer was unreadable";
            case "AI_WORKER_ERROR" -> "The worker refused the request";
            case "AI_CREDENTIALS_UNAVAILABLE" -> "Model credentials are unavailable";
            case "AI_VISION_UNSUPPORTED" -> "The model does not support image input";
            case "AI_APPLY_MISMATCH" -> "This application id was already used for different changes";
            case "AI_APPLY_INTERRUPTED" -> "Change application was interrupted; check its saved result";
            case "AI_APPLY_CONFLICT", "WORKSPACE_CONFLICT" -> "Project files changed; review the changes again";
            case "AI_BUSY" -> "The assistant is busy; try again later";
            case "AI_MODEL_REJECTED" -> "The model service refused the request";
            case "AI_MODEL_DISCONNECTED" -> "The model connection was interrupted";
            case "AI_MODEL_INCOMPLETE" -> "The model response is incomplete";
            case "AI_MODEL_UNAVAILABLE" -> "The model service is unavailable";
            case "AI_MODEL_PROTOCOL" -> "The model response format is unsupported";
            case "AI_READ_ONLY" -> "Chat mode only supports reading project context";
            case "AI_STOPPED" -> "The assistant request was stopped";
            case "AI_TOOL_BUDGET" -> "The assistant reached its tool call limit";
            case "AI_REVIEW_ISOLATED" -> "Review mode only supports file reads and isolated builds";
            case "PATH_FORBIDDEN" -> "The file is outside the assistant's allowed scope";
            case "AI_ATTACHMENT_TOO_LARGE" -> "The image attachment exceeds the size limit";
            case "AI_ATTACHMENT_EXPIRED" -> "The image attachment expired";
            case "AI_ATTACHMENT_UNAVAILABLE" -> "The image attachment is unavailable";
            case "AI_ATTACHMENT_NOT_FOUND" -> "The image attachment was not found";
            case "AI_ATTACHMENT_CONFLICT" -> "The image attachment changed";
            case "AI_IMAGE_INPUT_DISABLED" -> "Image input is not enabled";
            case "CAPTCHA_INVALID" -> "Captcha answer is invalid or expired";
            case "EMAIL_CODE_INVALID" -> "Email verification code is invalid or expired";
            case "AUTH_RATE_LIMITED" -> "Too many attempts; try again later";
            case "USERNAME_TAKEN" -> "Username is already taken";
            case "EMAIL_TAKEN" -> "Email is already registered";
            case "REGISTRATION_CLOSED" -> "Registration is closed";
            case "MAIL_NOT_CONFIGURED" -> "Email delivery is not configured";
            case "MAIL_SEND_FAILED" -> "Verification email could not be sent";
            case "CURRENT_PASSWORD_INVALID" -> "Current password is invalid";
            case "TEAM_NOT_FOUND" -> "Team not found";
            case "TEAM_DISBANDING" -> "Team is being disbanded";
            case "TEAM_LIMIT_REACHED" -> "Team limit reached";
            case "TEAM_MEMBER_LIMIT_REACHED" -> "Team member limit reached";
            case "TEAM_INVITEE_NOT_FOUND" -> "Target user was not found";
            case "TEAM_ALREADY_MEMBER" -> "User is already a member of this team";
            case "TEAM_MEMBER_REMOVING" -> "Member removal cleanup is still in progress";
            case "TEAM_INVITATION_ALREADY_PENDING" -> "An invitation is already pending for this user";
            case "TEAM_INVITATION_NOT_FOUND" -> "Team invitation not found";
            case "TEAM_INVITATION_NOT_PENDING" -> "Team invitation is no longer pending";
            case "TEAM_CAPTAIN_CANNOT_LEAVE" -> "Team captain cannot leave without disbanding";
            case "TEAM_TASK_NOT_FOUND" -> "Team task not found";
            case "TEAM_TEMPLATE_LOCKED" -> "Project template must match the team task template";
            case "TEAM_TASK_PROJECT_ALREADY_EXISTS" -> "You already have a project for this team task";
            case "TEAM_PROJECT_LIMIT_REACHED" -> "Team project limit reached";
            case "PROJECT_NAME_TAKEN" -> "Project name is already used in this scope";
            case "TEAM_MATERIAL_NOT_FOUND" -> "Team material not found";
            case "TEAM_MATERIAL_UNSUPPORTED" -> "Only JPG, PDF, DOCX and XLSX files are supported";
            case "TEAM_MATERIAL_TOO_LARGE" -> "Team material exceeds the 8 MiB file size limit";
            case "TEAM_MATERIAL_QUOTA_EXCEEDED" -> "Team material storage quota exceeded";
            case "TEAM_MATERIAL_PARSE_FAILED" -> "Team material could not be parsed";
            case "TEAM_MATERIAL_PARSER_BUSY" -> "Material parser is busy; try again shortly";
            case "TEAM_MATERIAL_PREVIEW_UNSUPPORTED" -> "Structured preview is only available for DOCX and XLSX materials";
            default -> "Request failed";
        };
    }
}
