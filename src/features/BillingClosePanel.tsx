"use client";

import { useState } from "react";
import type { ApBillItem } from "@/domain/apPayroll";
import type { ArInvoicePayload } from "@/domain/invoicePortal";
import type { BatchDraftRow } from "@/domain/policyMath";
import type { SavedVaultEntity } from "@/domain/storageAdapter";
import type { AssetCode, VaultState } from "@/domain/types";
import { defaultApStore } from "@/services/apStoreService";
import { ApRecurringCard } from "./ApRecurringCard";
import { ArInvoicingCard } from "./ArInvoicingCard";
import { CloseAndReconcileCard } from "./CloseAndReconcileCard";
import { PanelErrorBoundary } from "./shared/PanelErrorBoundary";

export function BillingClosePanel({
  vault, allEntities, openBoardKey = 0, deployingSubsidiary = false, onDeploySubsidiary, onStageBatch, onStageSingle, onToast,
}: {
  vault: VaultState;
  allEntities?: Array<{ entity: SavedVaultEntity; vault: VaultState | null }>;
  openBoardKey?: number;
  deployingSubsidiary?: boolean;
  onDeploySubsidiary?: () => void;
  onStageBatch: (rows: BatchDraftRow[]) => void;
  onStageSingle: (assetCode: AssetCode, amountStr: string) => void;
  onToast: (msg: string, tone: "ok" | "error") => void;
}) {
  const [arInvoices, setArInvoices] = useState<ArInvoicePayload[]>(() => defaultApStore().listArInvoices(vault.vaultId));
  const [apBills, setApBills] = useState<ApBillItem[]>(() => defaultApStore().listApBills(vault.vaultId));

  return (
    <div className="space-y-5">
      <PanelErrorBoundary panelName="AR Invoicing">
        <ArInvoicingCard vault={vault} invoices={arInvoices} onInvoicesChange={setArInvoices} onToast={onToast} />
      </PanelErrorBoundary>
      <PanelErrorBoundary panelName="AP Bills & Recurring">
        <ApRecurringCard vault={vault} bills={apBills} onBillsChange={setApBills} onStageBatch={onStageBatch} onStageSingle={onStageSingle} onToast={onToast} />
      </PanelErrorBoundary>
      <PanelErrorBoundary panelName="Month-End Close & Reconciliation">
        <CloseAndReconcileCard vault={vault} arInvoices={arInvoices} apBills={apBills} allEntities={allEntities} openBoardKey={openBoardKey} deployingSubsidiary={deployingSubsidiary} onDeploySubsidiary={onDeploySubsidiary} onToast={onToast} />
      </PanelErrorBoundary>
    </div>
  );
}
