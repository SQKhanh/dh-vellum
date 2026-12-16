import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { makeMockVaultState } from "@/domain/testFixtures";
import { QuorumActionBar } from "./QuorumActionBar";

describe("QuorumActionBar cross-device permissions ([MAJOR-1])", () => {
  const cfg = makeMockVaultState().config;

  it("unlocks Hardware Cosign (w=1) on Pending when signers === null + registered Freighter CFO while locking sandbox keys", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuorumActionBar, {
        itemId: 7,
        prefix: "p",
        status: "Pending",
        approvalWeight: 0,
        pqApproved: false,
        needsPq: false,
        remainingSec: 0,
        config: cfg,
        signers: null,
        hasHardwareCosigner: true,
        canWriteSandbox: false,
        isCfo: true,
        isReadOnlyAuditor: false,
        canExecuteOverride: true,
        busy: null,
        onApprove: vi.fn(),
        onExecute: vi.fn(),
        onCancel: vi.fn(),
      }),
    );

    expect(html).toContain(">Hardware Cosign (w=1)</button>");
    expect(html).not.toMatch(/disabled=""[^>]*>Hardware Cosign \(w=1\)/);
    expect(html).toMatch(/disabled=""[^>]*>Sandbox P-256 \(w=1\)/);
    expect(html).toMatch(/disabled=""[^>]*>ML-DSA-65 \(w=2\)/);
    expect(html).toMatch(/disabled=""[^>]*>Cancel</);
  });

  it("unlocks permissionless Execute Settlement on Approved with signers === null when canExecuteOverride is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuorumActionBar, {
        itemId: 8,
        prefix: "b",
        status: "Approved",
        approvalWeight: cfg.quorumThreshold,
        pqApproved: false,
        needsPq: false,
        remainingSec: 0,
        config: cfg,
        signers: null,
        hasHardwareCosigner: false,
        canWriteSandbox: false,
        isCfo: false,
        isReadOnlyAuditor: false,
        canExecuteOverride: true,
        busy: null,
        onApprove: vi.fn(),
        onExecute: vi.fn(),
        onCancel: vi.fn(),
      }),
    );

    expect(html).toContain(">Execute Settlement</button>");
    expect(html).not.toMatch(/disabled=""[^>]*>Execute Settlement</);
    expect(html).toMatch(/disabled=""[^>]*>Cancel</);
  });

  it("locks Execute Settlement when needsPq is true and pqApproved is false even after weight reaches quorum ([INFO-1])", () => {
    const htmlBlocked = renderToStaticMarkup(
      React.createElement(QuorumActionBar, {
        itemId: 9,
        prefix: "p",
        status: "Approved",
        approvalWeight: cfg.quorumThreshold,
        pqApproved: false,
        needsPq: true,
        remainingSec: 0,
        config: cfg,
        signers: null,
        hasHardwareCosigner: false,
        canWriteSandbox: true,
        isCfo: true,
        isReadOnlyAuditor: false,
        canExecuteOverride: true,
        busy: null,
        onApprove: vi.fn(),
        onExecute: vi.fn(),
        onCancel: vi.fn(),
      }),
    );
    expect(htmlBlocked).toMatch(/disabled=""[^>]*>Execute Settlement</);

    const htmlPqOk = renderToStaticMarkup(
      React.createElement(QuorumActionBar, {
        itemId: 9,
        prefix: "p",
        status: "Approved",
        approvalWeight: cfg.quorumThreshold,
        pqApproved: true,
        needsPq: true,
        remainingSec: 0,
        config: cfg,
        signers: null,
        hasHardwareCosigner: false,
        canWriteSandbox: true,
        isCfo: true,
        isReadOnlyAuditor: false,
        canExecuteOverride: true,
        busy: null,
        onApprove: vi.fn(),
        onExecute: vi.fn(),
        onCancel: vi.fn(),
      }),
    );
    expect(htmlPqOk).not.toMatch(/disabled=""[^>]*>Execute Settlement</);
  });
});
