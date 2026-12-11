"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { AxiosError } from "axios";
import { CheckCheck, ClipboardPaste, Plus, Trash2, Undo2, Wand2 } from "lucide-react";
import api from "@/lib/api/axios";
import { useAuth } from "@/app/auth/auth-context";
import { useToast } from "@/hooks/use-toast";
import BankAccountSelect, { useBankAccounts } from "@/components/BankAccountSelect";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface BookEntry {
  EntryID: number;
  EntryDate: string;
  Direction: "IN" | "OUT";
  Amount: number | string;
  Category: string;
  Description: string | null;
  ReconStatus: "PENDING" | "RECONCILED";
}

interface StatementLine {
  StatementLineID: number;
  TxnDate: string;
  Description: string | null;
  Reference: string | null;
  Direction: "IN" | "OUT";
  Amount: number | string;
  ReconStatus: "PENDING" | "RECONCILED";
  // Set when the line was copied from a bank entry typed into the Cashbook.
  SourceEntryID?: number | null;
}

interface Summary {
  bookBalance: number;
  reconciledBalance: number;
  pendingBookIn: number;
  pendingBookOut: number;
  pendingBookCount: number;
  pendingStatementIn: number;
  pendingStatementOut: number;
  pendingStatementCount: number;
}

interface Reconciliation {
  ReconciliationID: number;
  BookTotal: number | string;
  StatementTotal: number | string;
  Note: string | null;
  CreatedAt: string;
  CreatedByName: string | null;
  entries: BookEntry[];
  statementLines: StatementLine[];
}

interface DraftLine {
  id: string;
  txnDate: string;
  description: string;
  reference: string;
  deposit: string;
  withdrawal: string;
}

interface MatchPair {
  entry: BookEntry;
  line: StatementLine;
}

const formatCurrency = (amount: number) =>
  `Rs. ${Number(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatDay = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : format(date, "yyyy-MM-dd");
};

const signed = (row: { Direction: "IN" | "OUT"; Amount: number | string }) =>
  (row.Direction === "IN" ? 1 : -1) * Number(row.Amount);

const round2 = (value: number) => Math.round(value * 100) / 100;

const categoryLabel = (category: string) =>
  category
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

const newDraftLine = (): DraftLine => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  txnDate: "",
  description: "",
  reference: "",
  deposit: "",
  withdrawal: "",
});

// Accepts 2026-12-05, 05/12/2026, 05-12-2026, 05.12.2026 (day first, as on Sri Lankan statements)
const parseStatementDate = (raw: string): string => {
  const value = raw.trim();
  if (!value) return "";
  let match = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (match) {
    return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  }
  match = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (match) {
    const year = match[3].length === 2 ? `20${match[3]}` : match[3];
    return `${year}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  }
  return "";
};

const parseAmount = (raw: string) => {
  const cleaned = raw.replace(/[^0-9.\-]/g, "");
  const value = parseFloat(cleaned);
  return Number.isFinite(value) ? Math.abs(value) : 0;
};

export default function BankReconciliationPage() {
  const { user, getBusinessLineID } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const businessLineId = getBusinessLineID();

  const canManage = ["superuser", "admin", "management"].includes(user?.userType || "");

  const [bankAccountId, setBankAccountId] = useState("");
  const { accounts: bankAccountOptions } = useBankAccounts();

  // Open the first bank account straight away.
  useEffect(() => {
    if (!bankAccountId && bankAccountOptions.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setBankAccountId(String(bankAccountOptions[0].BankAccountID));
    }
  }, [bankAccountId, bankAccountOptions]);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [tab, setTab] = useState<"pending" | "history">("pending");

  const [summary, setSummary] = useState<Summary | null>(null);
  const [bookEntries, setBookEntries] = useState<BookEntry[]>([]);
  const [statementLines, setStatementLines] = useState<StatementLine[]>([]);
  const [history, setHistory] = useState<Reconciliation[]>([]);
  const [loading, setLoading] = useState(false);

  const [selectedEntries, setSelectedEntries] = useState<Set<number>>(new Set());
  const [selectedLines, setSelectedLines] = useState<Set<number>>(new Set());
  const [note, setNote] = useState("");
  const [matching, setMatching] = useState(false);
  const [confirmBookOnly, setConfirmBookOnly] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [draftLines, setDraftLines] = useState<DraftLine[]>(() => Array.from({ length: 5 }, newDraftLine));
  const [savingLines, setSavingLines] = useState(false);

  const [autoPairs, setAutoPairs] = useState<MatchPair[] | null>(null);
  const [autoMatching, setAutoMatching] = useState(false);
  const [undoingId, setUndoingId] = useState<number | null>(null);

  useEffect(() => {
    if (user && !canManage) router.push("/dashboard");
  }, [user, canManage, router]);

  const showError = useCallback(
    (error: unknown, fallback: string) => {
      const axiosError = error as AxiosError<{ message?: string }>;
      toast({
        title: "Error",
        description: axiosError.response?.data?.message || fallback,
        variant: "destructive",
      });
    },
    [toast]
  );

  const loadAll = useCallback(async () => {
    if (!businessLineId || !bankAccountId) return;
    setLoading(true);
    try {
      const params = {
        businessLineId,
        bankAccountId,
        status: "PENDING",
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      };
      const [summaryRes, bookRes, linesRes, historyRes] = await Promise.all([
        api.get("/bank-reconciliation/summary", { params: { businessLineId, bankAccountId } }),
        api.get("/bank-reconciliation/book-entries", { params }),
        api.get("/bank-reconciliation/statement-lines", { params }),
        api.get("/bank-reconciliation/reconciliations", { params: { businessLineId, bankAccountId } }),
      ]);
      setSummary(summaryRes.data);
      setBookEntries(bookRes.data.data || []);
      setStatementLines(linesRes.data.data || []);
      setHistory(historyRes.data.data || []);
      setSelectedEntries(new Set());
      setSelectedLines(new Set());
    } catch (error) {
      showError(error, "Failed to load reconciliation data");
    } finally {
      setLoading(false);
    }
  }, [businessLineId, bankAccountId, startDate, endDate, showError]);

  useEffect(() => {
    // Reload whenever the account or date range changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAll();
  }, [loadAll]);

  const selectedEntryRows = useMemo(
    () => bookEntries.filter((e) => selectedEntries.has(e.EntryID)),
    [bookEntries, selectedEntries]
  );
  const selectedLineRows = useMemo(
    () => statementLines.filter((l) => selectedLines.has(l.StatementLineID)),
    [statementLines, selectedLines]
  );
  const bookNet = round2(selectedEntryRows.reduce((sum, e) => sum + signed(e), 0));
  const statementNet = round2(selectedLineRows.reduce((sum, l) => sum + signed(l), 0));
  const difference = round2(bookNet - statementNet);
  const totalsAgree = Math.abs(difference) < 0.01;

  const canReconcile =
    selectedEntryRows.length > 0 && (selectedLineRows.length === 0 || totalsAgree) && !matching;

  const toggle = (setter: React.Dispatch<React.SetStateAction<Set<number>>>, id: number, on: boolean) =>
    setter((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const runMatch = async (entryIds: number[], statementLineIds: number[], matchNote?: string) => {
    return api.post("/bank-reconciliation/match", {
      businessLineId,
      bankAccountId: Number(bankAccountId),
      entryIds,
      statementLineIds,
      note: matchNote || undefined,
    });
  };

  const handleReconcile = async () => {
    if (!canReconcile) return;
    if (selectedLineRows.length === 0 && !confirmBookOnly) {
      setConfirmBookOnly(true);
      return;
    }
    setMatching(true);
    try {
      const response = await runMatch(
        selectedEntryRows.map((e) => e.EntryID),
        selectedLineRows.map((l) => l.StatementLineID),
        note
      );
      toast({ title: "Reconciled", description: response.data?.message });
      setNote("");
      setConfirmBookOnly(false);
      await loadAll();
    } catch (error) {
      showError(error, "Failed to reconcile");
    } finally {
      setMatching(false);
    }
  };

  // Pair statement lines and cash book entries that have the same amount and
  // direction, within 7 days, when each side has exactly one candidate.
  const findAutoPairs = () => {
    const pairs: MatchPair[] = [];
    const usedEntries = new Set<number>();
    const dayMs = 24 * 60 * 60 * 1000;

    // Lines copied from the Cashbook pair with their own entry first.
    const pendingLines: StatementLine[] = [];
    for (const line of statementLines) {
      const source = line.SourceEntryID
        ? bookEntries.find((entry) => entry.EntryID === line.SourceEntryID && !usedEntries.has(entry.EntryID))
        : undefined;
      if (source) {
        usedEntries.add(source.EntryID);
        pairs.push({ entry: source, line });
      } else {
        pendingLines.push(line);
      }
    }

    for (const line of pendingLines) {
      const candidates = bookEntries.filter(
        (entry) =>
          !usedEntries.has(entry.EntryID) &&
          entry.Direction === line.Direction &&
          Math.abs(Number(entry.Amount) - Number(line.Amount)) < 0.01 &&
          Math.abs(new Date(entry.EntryDate).getTime() - new Date(line.TxnDate).getTime()) <= 7 * dayMs
      );
      const rivals = pendingLines.filter(
        (other) =>
          other.StatementLineID !== line.StatementLineID &&
          other.Direction === line.Direction &&
          Math.abs(Number(other.Amount) - Number(line.Amount)) < 0.01
      );
      if (candidates.length === 1 && rivals.length === 0) {
        usedEntries.add(candidates[0].EntryID);
        pairs.push({ entry: candidates[0], line });
      }
    }
    setAutoPairs(pairs);
  };

  const applyAutoPairs = async () => {
    if (!autoPairs || autoPairs.length === 0) return;
    setAutoMatching(true);
    let done = 0;
    try {
      for (const pair of autoPairs) {
        await runMatch([pair.entry.EntryID], [pair.line.StatementLineID], "Auto-matched by amount");
        done += 1;
      }
      toast({ title: "Matched", description: `${done} pair${done === 1 ? "" : "s"} reconciled.` });
    } catch (error) {
      showError(error, `Stopped after ${done} matches`);
    } finally {
      setAutoMatching(false);
      setAutoPairs(null);
      await loadAll();
    }
  };

  const handleUndo = async (reconciliationId: number) => {
    setUndoingId(reconciliationId);
    try {
      await api.delete(`/bank-reconciliation/reconciliations/${reconciliationId}`, {
        params: { businessLineId },
      });
      toast({ title: "Undone", description: "Entries are pending again." });
      await loadAll();
    } catch (error) {
      showError(error, "Failed to undo");
    } finally {
      setUndoingId(null);
    }
  };

  const handleDeleteLine = async (line: StatementLine) => {
    try {
      await api.delete(`/bank-reconciliation/statement-lines/${line.StatementLineID}`, {
        params: { businessLineId },
      });
      await loadAll();
    } catch (error) {
      showError(error, "Failed to delete line");
    }
  };

  // ---------- statement line entry ----------
  const updateDraft = (id: string, patch: Partial<DraftLine>) =>
    setDraftLines((prev) => prev.map((line) => (line.id === id ? { ...line, ...patch } : line)));

  // Paste rows copied from Excel / the bank's online statement:
  // Date | Description | Reference | Deposit | Withdrawal   (Reference optional)
  const handlePaste = (event: React.ClipboardEvent) => {
    const text = event.clipboardData.getData("text");
    if (!text.includes("\t") && !text.includes("\n")) return;
    event.preventDefault();

    const parsed: DraftLine[] = [];
    for (const row of text.split(/\r?\n/)) {
      const cells = row.split("\t");
      if (cells.every((c) => !c.trim())) continue;
      const txnDate = parseStatementDate(cells[0] || "");
      if (!txnDate) continue; // header or junk row
      let description = "";
      let reference = "";
      let deposit = 0;
      let withdrawal = 0;
      if (cells.length >= 5) {
        [description, reference] = [cells[1] || "", cells[2] || ""];
        deposit = parseAmount(cells[3] || "");
        withdrawal = parseAmount(cells[4] || "");
      } else if (cells.length === 4) {
        description = cells[1] || "";
        deposit = parseAmount(cells[2] || "");
        withdrawal = parseAmount(cells[3] || "");
      } else if (cells.length === 3) {
        // Date | Description | Amount (negative = withdrawal)
        description = cells[1] || "";
        const raw = (cells[2] || "").trim();
        const amount = parseAmount(raw);
        if (raw.startsWith("-") || raw.startsWith("(")) withdrawal = amount;
        else deposit = amount;
      }
      parsed.push({
        ...newDraftLine(),
        txnDate,
        description: description.trim(),
        reference: reference.trim(),
        deposit: deposit ? String(deposit) : "",
        withdrawal: withdrawal ? String(withdrawal) : "",
      });
    }

    if (parsed.length === 0) {
      toast({
        title: "Nothing pasted",
        description: "Copy rows with Date, Description, Deposit and Withdrawal columns.",
        variant: "destructive",
      });
      return;
    }
    setDraftLines((prev) => [...prev.filter((l) => l.txnDate || l.deposit || l.withdrawal), ...parsed]);
    toast({ title: "Rows pasted", description: `${parsed.length} statement rows added. Check them, then save.` });
  };

  const draftReady = draftLines.filter((l) => l.txnDate || l.deposit || l.withdrawal || l.description);
  const draftIn = draftReady.reduce((sum, l) => sum + (parseFloat(l.deposit) || 0), 0);
  const draftOut = draftReady.reduce((sum, l) => sum + (parseFloat(l.withdrawal) || 0), 0);

  const saveDraftLines = async () => {
    if (draftReady.length === 0) return;
    for (const [index, line] of draftReady.entries()) {
      const dep = parseFloat(line.deposit) || 0;
      const wd = parseFloat(line.withdrawal) || 0;
      if (!line.txnDate || (dep <= 0 && wd <= 0) || (dep > 0 && wd > 0)) {
        toast({
          title: `Check row ${index + 1}`,
          description: "Each row needs a date and either a deposit or a withdrawal.",
          variant: "destructive",
        });
        return;
      }
    }
    setSavingLines(true);
    try {
      const response = await api.post("/bank-reconciliation/statement-lines", {
        businessLineId,
        bankAccountId: Number(bankAccountId),
        lines: draftReady.map((l) => ({
          txnDate: l.txnDate,
          description: l.description,
          reference: l.reference,
          deposit: parseFloat(l.deposit) || 0,
          withdrawal: parseFloat(l.withdrawal) || 0,
        })),
      });
      toast({ title: "Saved", description: response.data?.message });
      setAddOpen(false);
      setDraftLines(Array.from({ length: 5 }, newDraftLine));
      await loadAll();
    } catch (error) {
      showError(error, "Failed to save statement lines");
    } finally {
      setSavingLines(false);
    }
  };

  if (!canManage) return null;

  const amountCells = (row: { Direction: "IN" | "OUT"; Amount: number | string }) => (
    <>
      <TableCell className="text-right tabular-nums text-green-700">
        {row.Direction === "IN" ? formatCurrency(Number(row.Amount)) : ""}
      </TableCell>
      <TableCell className="text-right tabular-nums text-red-600">
        {row.Direction === "OUT" ? formatCurrency(Number(row.Amount)) : ""}
      </TableCell>
    </>
  );

  return (
    <>
      <Card>
        <CardHeader className="bg-gray-50 border-b border-gray-200 flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
          <div className="min-w-0 flex-1">
            <CardTitle className="text-xl font-semibold text-gray-800">Bank Reconciliation</CardTitle>
            <p className="text-sm text-muted-foreground mt-1">
              Cash book entries and bank statement lines start as pending. Tick the ones that match and
              reconcile them — they become final.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2 shrink-0">
            <div className="w-60">
              <Label className="text-xs">Bank account</Label>
              <BankAccountSelect value={bankAccountId} onChange={setBankAccountId} />
            </div>
            <div>
              <Label className="text-xs" htmlFor="br-from">From</Label>
              <Input id="br-from" type="date" className="w-[150px]" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs" htmlFor="br-to">To</Label>
              <Input id="br-to" type="date" className="w-[150px]" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 space-y-4">
          {!bankAccountId ? (
            <div className="py-16 text-center text-muted-foreground">
              Choose a bank account to start reconciling.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { label: "Cash book balance", value: summary?.bookBalance },
                  { label: "Reconciled balance", value: summary?.reconciledBalance },
                  {
                    label: `Pending in cash book (${summary?.pendingBookCount ?? 0})`,
                    value: summary ? summary.pendingBookIn - summary.pendingBookOut : undefined,
                  },
                  {
                    label: `Pending statement lines (${summary?.pendingStatementCount ?? 0})`,
                    value: summary ? summary.pendingStatementIn - summary.pendingStatementOut : undefined,
                  },
                ].map((card) => (
                  <Card key={card.label}>
                    <CardContent className="p-3">
                      <div className="text-xs text-muted-foreground">{card.label}</div>
                      {summary === null || loading ? (
                        <Skeleton className="h-6 w-24 mt-1" />
                      ) : (
                        <div className="text-lg font-bold tabular-nums">{formatCurrency(card.value ?? 0)}</div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>

              <Tabs value={tab} onValueChange={(v) => setTab(v as "pending" | "history")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <TabsList>
                    <TabsTrigger value="pending">Pending</TabsTrigger>
                    <TabsTrigger value="history">Reconciled ({history.length})</TabsTrigger>
                  </TabsList>
                  {tab === "pending" && (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={findAutoPairs}
                        disabled={statementLines.length === 0 || bookEntries.length === 0}
                      >
                        <Wand2 className="h-4 w-4 mr-1" />
                        Auto-match exact amounts
                      </Button>
                      <Button size="sm" onClick={() => setAddOpen(true)}>
                        <Plus className="h-4 w-4 mr-1" />
                        Add statement lines
                      </Button>
                    </div>
                  )}
                </div>

                <TabsContent value="pending" className="space-y-4">
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                    <div className="rounded-md border">
                      <div className="flex items-center justify-between px-3 py-2 border-b bg-gray-50">
                        <span className="font-semibold text-sm">Cash book — pending ({bookEntries.length})</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() =>
                            setSelectedEntries(
                              selectedEntries.size === bookEntries.length
                                ? new Set()
                                : new Set(bookEntries.map((e) => e.EntryID))
                            )
                          }
                          disabled={bookEntries.length === 0}
                        >
                          {selectedEntries.size === bookEntries.length && bookEntries.length > 0 ? "Clear" : "Select all"}
                        </Button>
                      </div>
                      <div className="max-h-[55vh] overflow-y-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead className="w-8" />
                              <TableHead>Date</TableHead>
                              <TableHead>Details</TableHead>
                              <TableHead className="text-right">In</TableHead>
                              <TableHead className="text-right">Out</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {loading ? (
                              <TableRow>
                                <TableCell colSpan={5} className="text-center py-6">Loading…</TableCell>
                              </TableRow>
                            ) : bookEntries.length === 0 ? (
                              <TableRow>
                                <TableCell colSpan={5} className="text-center py-6 text-muted-foreground">
                                  Nothing pending in the cash book for this account
                                </TableCell>
                              </TableRow>
                            ) : (
                              bookEntries.map((entry) => (
                                <TableRow
                                  key={entry.EntryID}
                                  className="cursor-pointer"
                                  data-state={selectedEntries.has(entry.EntryID) ? "selected" : undefined}
                                  onClick={() =>
                                    toggle(setSelectedEntries, entry.EntryID, !selectedEntries.has(entry.EntryID))
                                  }
                                >
                                  <TableCell onClick={(e) => e.stopPropagation()}>
                                    <Checkbox
                                      aria-label="Select entry"
                                      checked={selectedEntries.has(entry.EntryID)}
                                      onCheckedChange={(c) => toggle(setSelectedEntries, entry.EntryID, c === true)}
                                    />
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap">{formatDay(entry.EntryDate)}</TableCell>
                                  <TableCell className="max-w-[260px]">
                                    <div className="truncate" title={entry.Description || ""}>
                                      {entry.Description || "—"}
                                    </div>
                                    <div className="text-[11px] text-muted-foreground">{categoryLabel(entry.Category)}</div>
                                  </TableCell>
                                  {amountCells(entry)}
                                </TableRow>
                              ))
                            )}
                          </TableBody>
                        </Table>
                      </div>
                    </div>

                    <div className="rounded-md border">
                      <div className="flex items-center justify-between px-3 py-2 border-b bg-gray-50">
                        <span className="font-semibold text-sm">Bank statement — pending ({statementLines.length})</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() =>
                            setSelectedLines(
                              selectedLines.size === statementLines.length
                                ? new Set()
                                : new Set(statementLines.map((l) => l.StatementLineID))
                            )
                          }
                          disabled={statementLines.length === 0}
                        >
                          {selectedLines.size === statementLines.length && statementLines.length > 0 ? "Clear" : "Select all"}
                        </Button>
                      </div>
                      <div className="max-h-[55vh] overflow-y-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead className="w-8" />
                              <TableHead>Date</TableHead>
                              <TableHead>Details</TableHead>
                              <TableHead className="text-right">In</TableHead>
                              <TableHead className="text-right">Out</TableHead>
                              <TableHead className="w-8" />
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {loading ? (
                              <TableRow>
                                <TableCell colSpan={6} className="text-center py-6">Loading…</TableCell>
                              </TableRow>
                            ) : statementLines.length === 0 ? (
                              <TableRow>
                                <TableCell colSpan={6} className="text-center py-6 text-muted-foreground">
                                  No statement lines yet. Bank entries you add in the Cashbook appear here, or use “Add statement lines” to paste rows from the bank statement.
                                </TableCell>
                              </TableRow>
                            ) : (
                              statementLines.map((line) => (
                                <TableRow
                                  key={line.StatementLineID}
                                  className="cursor-pointer"
                                  data-state={selectedLines.has(line.StatementLineID) ? "selected" : undefined}
                                  onClick={() =>
                                    toggle(setSelectedLines, line.StatementLineID, !selectedLines.has(line.StatementLineID))
                                  }
                                >
                                  <TableCell onClick={(e) => e.stopPropagation()}>
                                    <Checkbox
                                      aria-label="Select statement line"
                                      checked={selectedLines.has(line.StatementLineID)}
                                      onCheckedChange={(c) => toggle(setSelectedLines, line.StatementLineID, c === true)}
                                    />
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap">{formatDay(line.TxnDate)}</TableCell>
                                  <TableCell className="max-w-[220px]">
                                    <div className="truncate" title={line.Description || ""}>{line.Description || "—"}</div>
                                    {line.SourceEntryID ? (
                                      <Badge variant="outline" className="mt-0.5 text-[10px] px-1.5 py-0 font-normal">
                                        From Cashbook
                                      </Badge>
                                    ) : (
                                      line.Reference && (
                                        <div className="text-[11px] text-muted-foreground">Ref {line.Reference}</div>
                                      )
                                    )}
                                  </TableCell>
                                  {amountCells(line)}
                                  <TableCell onClick={(e) => e.stopPropagation()}>
                                    {!line.SourceEntryID && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 w-7 p-0 hover:text-red-600"
                                      aria-label="Delete statement line"
                                      onClick={() => handleDeleteLine(line)}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                    )}
                                  </TableCell>
                                </TableRow>
                              ))
                            )}
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  </div>

                  <div className="sticky bottom-0 z-10 rounded-md border bg-background/95 backdrop-blur p-3 flex flex-col gap-3 md:flex-row md:items-center md:justify-between shadow-sm">
                    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                      <span>
                        Cash book: <b>{selectedEntryRows.length}</b> selected ·{" "}
                        <b className="tabular-nums">{formatCurrency(bookNet)}</b>
                      </span>
                      <span>
                        Statement: <b>{selectedLineRows.length}</b> selected ·{" "}
                        <b className="tabular-nums">{formatCurrency(statementNet)}</b>
                      </span>
                      {selectedLineRows.length > 0 && (
                        <span className={totalsAgree ? "text-green-700" : "text-red-600"}>
                          {totalsAgree ? "Totals match" : `Difference ${formatCurrency(difference)}`}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2 items-center">
                      <Input
                        className="w-48"
                        placeholder="Note (optional)"
                        value={note}
                        maxLength={255}
                        onChange={(e) => setNote(e.target.value)}
                      />
                      <Button onClick={handleReconcile} disabled={!canReconcile}>
                        <CheckCheck className="h-4 w-4 mr-1" />
                        {matching ? "Reconciling…" : "Reconcile selected"}
                      </Button>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="history">
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader className="bg-gray-50">
                        <TableRow>
                          <TableHead>Reconciled on</TableHead>
                          <TableHead>Cash book entries</TableHead>
                          <TableHead>Statement lines</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                          <TableHead>Note</TableHead>
                          <TableHead className="text-center w-24">Undo</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {history.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={6} className="text-center py-6 text-muted-foreground">
                              Nothing reconciled yet on this account
                            </TableCell>
                          </TableRow>
                        ) : (
                          history.map((recon) => (
                            <TableRow key={recon.ReconciliationID}>
                              <TableCell className="whitespace-nowrap align-top">
                                {format(new Date(recon.CreatedAt), "yyyy-MM-dd HH:mm")}
                                {recon.CreatedByName && (
                                  <div className="text-[11px] text-muted-foreground">by {recon.CreatedByName}</div>
                                )}
                              </TableCell>
                              <TableCell className="align-top text-xs">
                                {recon.entries.map((e) => (
                                  <div key={e.EntryID} className="truncate max-w-[260px]">
                                    {formatDay(e.EntryDate)} · {e.Description || categoryLabel(e.Category)} ·{" "}
                                    {formatCurrency(signed(e))}
                                  </div>
                                ))}
                              </TableCell>
                              <TableCell className="align-top text-xs">
                                {recon.statementLines.length === 0 ? (
                                  <Badge variant="secondary">Confirmed without statement</Badge>
                                ) : (
                                  recon.statementLines.map((l) => (
                                    <div key={l.StatementLineID} className="truncate max-w-[220px]">
                                      {formatDay(l.TxnDate)} · {l.Description || "—"} · {formatCurrency(signed(l))}
                                    </div>
                                  ))
                                )}
                              </TableCell>
                              <TableCell className="text-right tabular-nums align-top">
                                {formatCurrency(Number(recon.BookTotal))}
                              </TableCell>
                              <TableCell className="align-top text-xs">{recon.Note || "—"}</TableCell>
                              <TableCell className="text-center align-top">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleUndo(recon.ReconciliationID)}
                                  disabled={undoingId === recon.ReconciliationID}
                                  aria-label="Undo reconciliation"
                                >
                                  <Undo2 className="h-4 w-4" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </TabsContent>
              </Tabs>
            </>
          )}
        </CardContent>
      </Card>

      {/* Add statement lines */}
      <Dialog open={addOpen} onOpenChange={(open) => !savingLines && setAddOpen(open)}>
        <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto" onPaste={handlePaste}>
          <DialogHeader>
            <DialogTitle>Add bank statement lines</DialogTitle>
            <DialogDescription>
              Type the lines from the bank statement, or copy rows from Excel / the bank&apos;s online
              statement and press Ctrl+V here. Columns: Date, Description, Reference (optional), Deposit,
              Withdrawal.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-primary/5 px-3 py-2 text-sm">
            <span className="flex items-center gap-1 text-muted-foreground">
              <ClipboardPaste className="h-4 w-4" /> Paste works anywhere in this window
            </span>
            <span className="tabular-nums">
              Deposits <b className="text-green-700">{formatCurrency(draftIn)}</b> · Withdrawals{" "}
              <b className="text-red-600">{formatCurrency(draftOut)}</b>
            </span>
          </div>

          <div className="rounded-md border">
            <table className="w-full text-xs">
              <thead className="bg-muted/40">
                <tr className="text-left">
                  <th className="p-2 w-36">Date</th>
                  <th className="p-2">Description</th>
                  <th className="p-2 w-32">Reference</th>
                  <th className="p-2 w-32 text-right">Deposit (In)</th>
                  <th className="p-2 w-32 text-right">Withdrawal (Out)</th>
                  <th className="p-2 w-10" />
                </tr>
              </thead>
              <tbody>
                {draftLines.map((line) => (
                  <tr key={line.id} className="border-t">
                    <td className="p-1">
                      <Input
                        type="date"
                        className="h-8"
                        value={line.txnDate}
                        onChange={(e) => updateDraft(line.id, { txnDate: e.target.value })}
                      />
                    </td>
                    <td className="p-1">
                      <Input
                        className="h-8"
                        value={line.description}
                        onChange={(e) => updateDraft(line.id, { description: e.target.value })}
                      />
                    </td>
                    <td className="p-1">
                      <Input
                        className="h-8"
                        value={line.reference}
                        onChange={(e) => updateDraft(line.id, { reference: e.target.value })}
                      />
                    </td>
                    <td className="p-1">
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        className="h-8 text-right"
                        value={line.deposit}
                        onChange={(e) => updateDraft(line.id, { deposit: e.target.value })}
                      />
                    </td>
                    <td className="p-1">
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        className="h-8 text-right"
                        value={line.withdrawal}
                        onChange={(e) => updateDraft(line.id, { withdrawal: e.target.value })}
                      />
                    </td>
                    <td className="p-1 text-center">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0"
                        aria-label="Remove row"
                        onClick={() =>
                          setDraftLines((prev) =>
                            prev.length <= 1 ? [newDraftLine()] : prev.filter((l) => l.id !== line.id)
                          )
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDraftLines((prev) => [...prev, ...Array.from({ length: 5 }, newDraftLine)])}
            >
              <Plus className="h-4 w-4 mr-1" /> Add 5 rows
            </Button>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)} disabled={savingLines}>
              Cancel
            </Button>
            <Button onClick={saveDraftLines} disabled={savingLines || draftReady.length === 0}>
              {savingLines ? "Saving…" : `Save ${draftReady.length} line${draftReady.length === 1 ? "" : "s"}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Book-only confirmation */}
      <Dialog open={confirmBookOnly} onOpenChange={(open) => !matching && setConfirmBookOnly(open)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reconcile without statement lines?</DialogTitle>
            <DialogDescription>
              You selected {selectedEntryRows.length} cash book {selectedEntryRows.length === 1 ? "entry" : "entries"} (
              {formatCurrency(bookNet)}) but no bank statement lines. Do this only if you checked them against the
              bank directly (e.g. online banking).
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmBookOnly(false)} disabled={matching}>
              Cancel
            </Button>
            <Button onClick={handleReconcile} disabled={matching}>
              {matching ? "Reconciling…" : "Yes, mark as reconciled"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Auto-match preview */}
      <Dialog open={autoPairs !== null} onOpenChange={(open) => !open && !autoMatching && setAutoPairs(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Auto-match</DialogTitle>
            <DialogDescription>
              {autoPairs && autoPairs.length > 0
                ? `${autoPairs.length} statement line${autoPairs.length === 1 ? "" : "s"} have exactly one cash book entry with the same amount within 7 days. Check them, then reconcile.`
                : "No clear one-to-one matches found. Match the remaining lines by ticking them."}
            </DialogDescription>
          </DialogHeader>
          {autoPairs && autoPairs.length > 0 && (
            <div className="max-h-[50vh] overflow-y-auto rounded-md border text-xs divide-y">
              {autoPairs.map((pair) => (
                <div key={pair.line.StatementLineID} className="grid grid-cols-[1fr_auto_1fr] gap-2 p-2 items-center">
                  <div>
                    <div className="font-medium">{formatDay(pair.entry.EntryDate)} · {formatCurrency(signed(pair.entry))}</div>
                    <div className="text-muted-foreground truncate">{pair.entry.Description || categoryLabel(pair.entry.Category)}</div>
                  </div>
                  <span className="text-muted-foreground">↔</span>
                  <div>
                    <div className="font-medium">{formatDay(pair.line.TxnDate)} · {formatCurrency(signed(pair.line))}</div>
                    <div className="text-muted-foreground truncate">{pair.line.Description || "—"}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAutoPairs(null)} disabled={autoMatching}>
              Close
            </Button>
            {autoPairs && autoPairs.length > 0 && (
              <Button onClick={applyAutoPairs} disabled={autoMatching}>
                {autoMatching ? "Reconciling…" : `Reconcile ${autoPairs.length} pair${autoPairs.length === 1 ? "" : "s"}`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
