import {
  defaultRecurringTemplates, sanitizeApBills, sanitizeRecurringTemplates,
  type ApBillItem, type RecurringTemplate,
} from "@/domain/apPayroll";
import { decodePdfBytesToText, extractInvoiceFieldsFromText, type ParsedInvoiceFields } from "@/domain/invoiceParser";
import { decodeInvoiceToken, encodeInvoiceToken, type ArInvoiceDraft, type ArInvoicePayload } from "@/domain/invoicePortal";
import { safeJsonParse, type StorageAdapter } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { createBrowserStorageAdapter } from "./vaultRegistry";

const AR_PREFIX = "vellum:ar:v1:";
const AP_PREFIX = "vellum:ap:v1:";
const REC_PREFIX = "vellum:rec:v1:";
export const AP_STORE_UPDATED_EVENT = "vellum:ap-store-updated";
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const emitUpdate = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(AP_STORE_UPDATED_EVENT)); };

export async function hashBrowserFileSha256(
  file: File,
): Promise<{ sha256Hex: string; fileName: string; sizeBytes: number; parsedFields: ParsedInvoiceFields }> {
  if (file.size <= 0 || file.size > MAX_PDF_BYTES) {
    throw new Error("Invoice attachment must be between 1 byte and 25 MB.");
  }
  const buf = await file.arrayBuffer();
  const hashBuf = await crypto.subtle.digest("SHA-256", buf);
  const sha256Hex = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  let parsedFields: ParsedInvoiceFields = { extractedSignals: 0 };
  try {
    const text = await decodePdfBytesToText(new Uint8Array(buf));
    parsedFields = extractInvoiceFieldsFromText(text);
  } catch { /* fallback to empty parsed fields on binary/encrypted file */ }
  return { sha256Hex, fileName: file.name.slice(0, 80), sizeBytes: file.size, parsedFields };
}

export class ApStoreService {
  constructor(private readonly storage: StorageAdapter = createBrowserStorageAdapter()) {}

  listArInvoices(vaultId: string): ArInvoicePayload[] {
    const raw = safeJsonParse<unknown>(this.storage.getItem(`${AR_PREFIX}${vaultId}`));
    if (!Array.isArray(raw)) return [];
    const out: ArInvoicePayload[] = [];
    for (const tok of raw) {
      if (typeof tok !== "string") continue;
      const dec = decodeInvoiceToken(tok);
      if (dec.ok) out.push(dec.invoice);
    }
    return out;
  }

  saveArInvoice(draft: ArInvoiceDraft): { token: string; invoices: ArInvoicePayload[] } {
    const token = encodeInvoiceToken(draft);
    const existingTokens = safeJsonParse<unknown>(this.storage.getItem(`${AR_PREFIX}${draft.vaultId}`));
    const arr = Array.isArray(existingTokens) ? existingTokens.filter((x): x is string => typeof x === "string") : [];
    const nextTokens = [token, ...arr.filter((t) => t !== token)].slice(0, 50);
    this.storage.setItem(`${AR_PREFIX}${draft.vaultId}`, JSON.stringify(nextTokens));
    emitUpdate();
    return { token, invoices: this.listArInvoices(draft.vaultId) };
  }

  listApBills(vaultId: string): ApBillItem[] {
    const raw = safeJsonParse<unknown>(this.storage.getItem(`${AP_PREFIX}${vaultId}`));
    return sanitizeApBills(raw);
  }

  saveApBills(vaultId: string, bills: ApBillItem[]): ApBillItem[] {
    const clean = sanitizeApBills(bills);
    this.storage.setItem(`${AP_PREFIX}${vaultId}`, JSON.stringify(clean));
    emitUpdate();
    return clean;
  }

  listRecurringTemplates(vault: VaultState): RecurringTemplate[] {
    const raw = safeJsonParse<unknown>(this.storage.getItem(`${REC_PREFIX}${vault.vaultId}`));
    const clean = sanitizeRecurringTemplates(raw);
    return clean.length > 0 ? clean : defaultRecurringTemplates(vault);
  }

  saveRecurringTemplates(vaultId: string, list: RecurringTemplate[]): RecurringTemplate[] {
    const clean = sanitizeRecurringTemplates(list);
    this.storage.setItem(`${REC_PREFIX}${vaultId}`, JSON.stringify(clean));
    emitUpdate();
    return clean;
  }
}

export const defaultApStore = () => new ApStoreService();
