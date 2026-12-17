import {
  defaultRecurringTemplates,
  sanitizeApBills,
  sanitizeRecurringTemplates,
  type ApBillItem,
  type RecurringTemplate,
} from "@/domain/apPayroll";
import {
  decodePdfBytesToText,
  extractInvoiceFieldsFromText,
  type ParsedInvoiceFields,
} from "@/domain/invoiceParser";
import {
  decodeInvoiceToken,
  encodeInvoiceToken,
  type ArInvoiceDraft,
  type ArInvoicePayload,
} from "@/domain/invoicePortal";
import { emitStorageEvent, safeJsonParse, type StorageAdapter } from "@/domain/storageAdapter";
import type { VaultState } from "@/domain/types";
import { createBrowserStorageAdapter } from "./vaultRegistry";

const AR_PREFIX = "vellum:ar:v1:";
const AP_PREFIX = "vellum:ap:v1:";
const REC_PREFIX = "vellum:rec:v1:";
const MAX_PDF = 25 * 1024 * 1024;
export const AP_STORE_UPDATED_EVENT = "vellum:ap-store-updated";

export interface HashedInvoiceAttachment {
  sha256Hex: string;
  fileName: string;
  sizeBytes: number;
  parsedFields: ParsedInvoiceFields;
}

export async function hashBrowserFileSha256(file: File): Promise<HashedInvoiceAttachment> {
  if (file.size <= 0 || file.size > MAX_PDF) {
    throw new Error("Invoice attachment must be between 1 byte and 25 MB.");
  }
  const buf = await file.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  const sha256Hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  let parsedFields: ParsedInvoiceFields = { extractedSignals: 0 };
  try {
    parsedFields = extractInvoiceFieldsFromText(await decodePdfBytesToText(new Uint8Array(buf)));
  } catch {
    /* keep sha-only attachment result */
  }
  return {
    sha256Hex,
    fileName: file.name.slice(0, 80),
    sizeBytes: file.size,
    parsedFields,
  };
}

export class ApStoreService {
  constructor(private readonly storage: StorageAdapter = createBrowserStorageAdapter()) {}

  private writeList<T>(key: string, val: T): T {
    this.storage.setItem(key, JSON.stringify(val));
    emitStorageEvent(AP_STORE_UPDATED_EVENT);
    return val;
  }

  listArInvoices(vaultId: string): ArInvoicePayload[] {
    const raw = safeJsonParse<unknown>(this.storage.getItem(`${AR_PREFIX}${vaultId}`));
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw.flatMap((t) => {
      if (typeof t !== "string") {
        return [];
      }
      const dec = decodeInvoiceToken(t);
      return dec.ok ? [dec.invoice] : [];
    });
  }

  saveArInvoice(draft: ArInvoiceDraft): { token: string; invoices: ArInvoicePayload[] } {
    const tok = encodeInvoiceToken(draft);
    const old = safeJsonParse<unknown>(this.storage.getItem(`${AR_PREFIX}${draft.vaultId}`));
    const arr = Array.isArray(old)
      ? old.filter((x): x is string => typeof x === "string" && x !== tok)
      : [];
    this.writeList(`${AR_PREFIX}${draft.vaultId}`, [tok, ...arr].slice(0, 50));
    return { token: tok, invoices: this.listArInvoices(draft.vaultId) };
  }

  listApBills = (vaultId: string) =>
    sanitizeApBills(safeJsonParse(this.storage.getItem(`${AP_PREFIX}${vaultId}`)));

  saveApBills = (vaultId: string, bills: ApBillItem[]) =>
    this.writeList(`${AP_PREFIX}${vaultId}`, sanitizeApBills(bills));

  listRecurringTemplates(vault: VaultState): RecurringTemplate[] {
    const clean = sanitizeRecurringTemplates(
      safeJsonParse(this.storage.getItem(`${REC_PREFIX}${vault.vaultId}`)),
    );
    return clean.length > 0 ? clean : defaultRecurringTemplates(vault);
  }

  saveRecurringTemplates = (vaultId: string, list: RecurringTemplate[]) =>
    this.writeList(`${REC_PREFIX}${vaultId}`, sanitizeRecurringTemplates(list));
}

export const defaultApStore = () => new ApStoreService();
