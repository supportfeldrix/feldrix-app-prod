import { supabase } from "./supabase";
import { getFarmId } from "./farmSession";

/**
 * Feldrix — Finance attachments (invoices, receipts, slips).
 *
 * Files go to the private "finance-documents" bucket under
 * {user_id}/{finance_record_id}/{timestamp}-{name}; metadata is in
 * public.finance_attachments. Files are only ever shown through short-lived
 * signed URLs.
 */
const BUCKET = "finance-documents";
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB (bucket limit)
export const MAX_ATTACHMENTS_PER_RECORD = 10;
export const ATTACHMENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
/** For <input accept>. image/* lets phones offer the camera. */
export const ATTACHMENT_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

/** Returns an error message for a file the bucket would reject, or null. */
export function validateAttachment(file) {
  if (!ATTACHMENT_TYPES.includes(file.type)) {
    return `${file.name}: only PDF, JPG, PNG or WebP files can be attached.`;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `${file.name}: file is larger than 10 MB.`;
  }
  return null;
}

function safeName(name) {
  const cleaned = String(name || "file").normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/_+/g, "_");
  return cleaned.slice(-80) || "file";
}

export async function getAttachments(financeRecordId) {
  const { data, error } = await supabase
    .from("finance_attachments")
    .select("*")
    .eq("finance_record_id", financeRecordId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return data || [];
}

/** { [finance_record_id]: count } for the finance table's paperclip column. */
export async function getAttachmentCounts() {
  const { data, error } = await supabase.from("finance_attachments").select("finance_record_id");
  if (error) throw new Error(error.message);
  const counts = {};
  (data || []).forEach((a) => { counts[a.finance_record_id] = (counts[a.finance_record_id] || 0) + 1; });
  return counts;
}

export async function uploadAttachment(financeRecordId, file) {
  const problem = validateAttachment(file);
  if (problem) throw new Error(problem);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("You must be logged in.");

  const path = `${await getFarmId()}/${financeRecordId}/${Date.now()}-${safeName(file.name)}`;
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) throw new Error(`${file.name}: ${uploadError.message}`);

  const { data, error } = await supabase
    .from("finance_attachments")
    .insert([{
      user_id: await getFarmId(),
      finance_record_id: financeRecordId,
      storage_path: path,
      original_filename: file.name,
      mime_type: file.type,
      file_size: file.size,
    }])
    .select()
    .single();
  if (error) {
    // Don't leave an orphaned file if the metadata insert fails.
    await supabase.storage.from(BUCKET).remove([path]);
    throw new Error(`${file.name}: ${error.message}`);
  }
  return data;
}

/** Signed URL valid for `expiresIn` seconds (default 1 hour). */
export async function getAttachmentUrl(attachment, expiresIn = 3600) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(attachment.storage_path, expiresIn);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

export async function deleteAttachment(attachment) {
  const { error: storageError } = await supabase.storage.from(BUCKET).remove([attachment.storage_path]);
  if (storageError) throw new Error(storageError.message);
  const { error } = await supabase.from("finance_attachments").delete().eq("id", attachment.id);
  if (error) throw new Error(error.message);
}

/**
 * Remove all stored files for a finance record. Called before the record is
 * deleted (the attachment rows then go with it via ON DELETE CASCADE).
 * Fails soft: a missing table/bucket must not block deleting the record.
 */
export async function removeAttachmentFiles(financeRecordId) {
  try {
    const { data } = await supabase
      .from("finance_attachments")
      .select("storage_path")
      .eq("finance_record_id", financeRecordId);
    const paths = (data || []).map((a) => a.storage_path);
    if (paths.length > 0) await supabase.storage.from(BUCKET).remove(paths);
  } catch (e) {
    console.warn("removeAttachmentFiles failed:", e.message || e);
  }
}

export const formatFileSize = (bytes) =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
