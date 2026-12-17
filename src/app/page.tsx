import { TreasuryConsoleShell } from "@/features/TreasuryConsoleShell"
import { loadShowcaseSsrSnapshot } from "@/services/vaultReader"

export const dynamic = "force-dynamic"

export default async function HomePage() {
  const ssr = await loadShowcaseSsrSnapshot(5_500)
  return <TreasuryConsoleShell initialShowcaseVault={ssr?.vault ?? null} ssrFetchedAtMs={ssr?.fetchedAtMs ?? 0} />
}
