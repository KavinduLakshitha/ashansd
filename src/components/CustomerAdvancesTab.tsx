"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { AxiosError } from "axios";
import { HandCoins, Pencil, Plus, Trash2 } from "lucide-react";
import api from "@/lib/api/axios";
import { useToast } from "@/hooks/use-toast";
import BankAccountSelect from "@/components/BankAccountSelect";
import CashBookSelect from "@/components/CashBookSelect";
import { SearchableOptionSelect } from "@/components/SearchableOptionSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Method = "CASH" | "BANK_TRANSFER" | "CHEQUE";
type ChequeStage = "in_hand" | "awaiting" | "floating";

interface AdvanceUse {
  customerPaymentId: number;
  paymentDate: string;
  amount: number;
  bills: string[];
}

interface Advance {
  AdvanceID: number;
  CustomerID: number;
  CustomerName: string;
  AdvanceDate: string;
  PaymentMethod: Method;
  Amount: number;
  UsedAmount: number;
  Available: number;
  Remaining: number;
  Status: "ACTIVE" | "CANCELLED";
  AutoApply: boolean;
  CashBookID: number | null;
  CashBookName: string | null;
  BankAccountID: number | null;
  BankAccountName: string | null;
  ChequeNumber: string | null;
  ChequeBank: string | null;
  RealizeDate: string | null;
  ChequeStatus: string | null;
  Note: string | null;
  uses: AdvanceUse[];
  canEdit: boolean;
  editBlockedReason: string | null;
  canDelete: boolean;
  deleteBlockedReason: string | null;
}

interface CustomerOption {
  CustomerID: number;
  CustomerName: string;
}

interface FormState {
  advance: Advance | null; // null = new
  customerId: string;
  advanceDate: string;
  amount: string;
  method: Method;
  cashBookId: string;
  bankAccountId: string;
  chequeNumber: string;
  chequeBank: string;
  realizeDate: string;
  chequeStage: ChequeStage;
  depositBankAccountId: string;
  autoApply: boolean;
  note: string;
}

interface Bill {
  key: string;
  type: "credit" | "opening_balance";
  id: number;
  label: string;
  date: string;
  outstanding: number;
}

interface ApplyState {
  customerId: number;
  customerName: string;
  available: number;
  date: string;
  bills: Bill[];
  amounts: Record<string, string>;
  selected: Set<string>;
  loading: boolean;
}

const today = () => format(new Date(), "yyyy-MM-dd");

const formatCurrency = (amount: number) =>
  `Rs. ${Number(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const dayString = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) : format(date, "yyyy-MM-dd");
};

const round2 = (value: number) => Math.round(value * 100) / 100;

const methodLabel = (advance: Advance) => {
  if (advance.PaymentMethod === "BANK_TRANSFER") return `Bank${advance.BankAccountName ? ` — ${advance.BankAccountName}` : ""}`;
  if (advance.PaymentMethod === "CHEQUE") return `Cheque #${advance.ChequeNumber || "—"}`;
  return `Cash${advance.CashBookName ? ` — ${advance.CashBookName}` : ""}`;
};

const chequeBadge = (advance: Advance) => {
  if (advance.PaymentMethod !== "CHEQUE") return null;
  if (advance.ChequeStatus === "REALIZED") return <Badge variant="outline" className="text-[10px] px-1 py-0">realized</Badge>;
  if (advance.ChequeStatus === "BOUNCED") return <Badge variant="destructive" className="text-[10px] px-1 py-0">bounced</Badge>;
  return (
    <Badge variant="secondary" className="text-[10px] px-1 py-0" title="Can be used once the cheque is realized">
      waiting to realize
    </Badge>
  );
};

const emptyForm = (customerId = ""): FormState => ({
  advance: null,
  customerId,
  advanceDate: today(),
  amount: "",
  method: "CASH",
  cashBookId: "",
  bankAccountId: "",
  chequeNumber: "",
  chequeBank: "",
  realizeDate: today(),
  chequeStage: "in_hand",
  depositBankAccountId: "",
  autoApply: true,
  note: "",
});

interface CustomerAdvancesTabProps {
  businessLineId: number | string | null | undefined;
  customers: CustomerOption[];
  customerIds: number[];
  // Called after a change so pending lists and totals refresh.
  onChanged: () => void | Promise<void>;
}

// Advance payments: money a customer paid before there is a bill.
export default function CustomerAdvancesTab({ businessLineId, customers, customerIds, onChanged }: CustomerAdvancesTabProps) {
  const { toast } = useToast();
  const [advances, setAdvances] = useState<Advance[]>([]);
  const [loading, setLoading] = useState(false);
  const [showUsed, setShowUsed] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Advance | null>(null);
  const [apply, setApply] = useState<ApplyState | null>(null);
  const [busy, setBusy] = useState(false);

  const customerKey = customerIds.join(",");

  const showError = useCallback(
    (error: unknown, fallback: string) => {
      const axiosError = error as AxiosError<{ message?: string }>;
      toast({ title: "Error", description: axiosError.response?.data?.message || fallback, variant: "destructive" });
    },
    [toast]
  );

  const load = useCallback(async () => {
    if (!businessLineId) return;
    setLoading(true);
    try {
      const response = await api.get(`/payments/customer-advances/${businessLineId}`, {
        params: { customerIds: customerKey || undefined },
      });
      setAdvances(response.data.data || []);
    } catch (error) {
      showError(error, "Failed to load advances");
    } finally {
      setLoading(false);
    }
  }, [businessLineId, customerKey, showError]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const visible = useMemo(
    () => (showUsed ? advances : advances.filter((a) => a.Status === "ACTIVE" && a.Remaining > 0.009)),
    [advances, showUsed]
  );

  // Ready-to-use advance per customer, for the Apply button and totals.
  const availableByCustomer = useMemo(() => {
    const map = new Map<number, number>();
    for (const a of advances) map.set(a.CustomerID, round2((map.get(a.CustomerID) ?? 0) + a.Available));
    return map;
  }, [advances]);
  const totalAvailable = useMemo(() => round2(advances.reduce((s, a) => s + a.Available, 0)), [advances]);

  const customerOptions = useMemo(
    () => customers.map((c) => ({ value: String(c.CustomerID), label: c.CustomerName })),
    [customers]
  );

  const refreshAll = async () => {
    await load();
    await onChanged();
  };

  // ---- record / edit ----
  const openNew = () => setForm(emptyForm(customerIds.length === 1 ? String(customerIds[0]) : ""));

  const openEdit = (advance: Advance) =>
    setForm({
      advance,
      customerId: String(advance.CustomerID),
      advanceDate: dayString(advance.AdvanceDate),
      amount: String(advance.Amount),
      method: advance.PaymentMethod,
      cashBookId: advance.CashBookID ? String(advance.CashBookID) : "",
      bankAccountId: advance.BankAccountID ? String(advance.BankAccountID) : "",
      chequeNumber: advance.ChequeNumber || "",
      chequeBank: advance.ChequeBank || "",
      realizeDate: dayString(advance.RealizeDate),
      chequeStage: "in_hand",
      depositBankAccountId: "",
      autoApply: advance.AutoApply,
      note: advance.Note || "",
    });

  const moneyLocked = Boolean(form?.advance && !form.advance.canEdit);

  const saveForm = async () => {
    if (!form) return;
    const amount = Number(form.amount);
    if (!form.customerId) return toast({ title: "Select a customer", variant: "destructive" });
    if (!(amount > 0)) return toast({ title: "Enter an amount", variant: "destructive" });
    if (form.method === "BANK_TRANSFER" && !form.bankAccountId) {
      return toast({ title: "Select the bank account", variant: "destructive" });
    }
    if (!form.advance && form.method === "CHEQUE") {
      if (form.chequeStage !== "awaiting" && (!form.chequeNumber.trim() || !form.chequeBank.trim())) {
        return toast({ title: "Enter the cheque number and bank", variant: "destructive" });
      }
      if (form.chequeStage === "floating" && !form.depositBankAccountId) {
        return toast({ title: "Select the account the cheque was deposited to", variant: "destructive" });
      }
    }

    setBusy(true);
    try {
      if (form.advance) {
        const payload: Record<string, unknown> = { businessLineId, note: form.note, autoApply: form.autoApply };
        if (!moneyLocked) {
          Object.assign(payload, {
            amount,
            advanceDate: form.advanceDate,
            ...(form.method !== "CHEQUE"
              ? {
                  paymentMethod: form.method,
                  cashBookId: form.method === "CASH" ? form.cashBookId : undefined,
                  bankAccountId: form.method === "BANK_TRANSFER" ? Number(form.bankAccountId) : undefined,
                }
              : {
                  cheque: { chequeNumber: form.chequeNumber, bank: form.chequeBank, realizeDate: form.realizeDate },
                }),
          });
        }
        await api.put(`/payments/customer-advances/${form.advance.AdvanceID}`, payload);
        toast({ title: "Advance updated" });
      } else {
        const response = await api.post(`/payments/customer-advances`, {
          businessLineId,
          customerId: Number(form.customerId),
          amount,
          advanceDate: form.advanceDate,
          paymentMethod: form.method,
          cashBookId: form.method === "CASH" ? form.cashBookId || undefined : undefined,
          bankAccountId: form.method === "BANK_TRANSFER" ? Number(form.bankAccountId) : undefined,
          cheque:
            form.method === "CHEQUE"
              ? {
                  chequeNumber: form.chequeNumber,
                  bank: form.chequeBank,
                  realizeDate: form.realizeDate,
                  chequeStage: form.chequeStage,
                  depositBankAccountId: form.chequeStage === "floating" ? Number(form.depositBankAccountId) : undefined,
                }
              : undefined,
          autoApply: form.autoApply,
          note: form.note,
        });
        toast({ title: "Advance recorded", description: response.data?.message });
      }
      setForm(null);
      await refreshAll();
    } catch (error) {
      showError(error, "Failed to save advance");
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.delete(`/payments/customer-advances/${deleteTarget.AdvanceID}`, { params: { businessLineId } });
      toast({ title: "Advance deleted" });
      setDeleteTarget(null);
      await refreshAll();
    } catch (error) {
      showError(error, "Failed to delete advance");
    } finally {
      setBusy(false);
    }
  };

  // ---- apply to bills ----
  const openApply = async (customerId: number, customerName: string) => {
    const available = availableByCustomer.get(customerId) ?? 0;
    const state: ApplyState = {
      customerId,
      customerName,
      available,
      date: today(),
      bills: [],
      amounts: {},
      selected: new Set(),
      loading: true,
    };
    setApply(state);
    try {
      const response = await api.get(`/payments/pending/${businessLineId}`, { params: { customerId } });
      const credits = (response.data.pendingCredits || []) as {
        CreditPaymentID: number;
        InvoiceID?: string;
        SaleDate?: string;
        DueDate: string;
        Amount: number | string;
      }[];
      const balances = (response.data.pendingOpeningBalances || []) as {
        OpeningBalanceID: number;
        ReferenceID: string;
        BalanceDate: string;
        Amount: number | string;
      }[];
      const bills: Bill[] = [
        ...balances.map((b) => ({
          key: `ob-${b.OpeningBalanceID}`,
          type: "opening_balance" as const,
          id: b.OpeningBalanceID,
          label: `${b.ReferenceID} (opening balance)`,
          date: dayString(b.BalanceDate),
          outstanding: Number(b.Amount),
        })),
        ...credits.map((c) => ({
          key: `cr-${c.CreditPaymentID}`,
          type: "credit" as const,
          id: Number(c.CreditPaymentID),
          label: c.InvoiceID || `Credit #${c.CreditPaymentID}`,
          date: dayString(c.SaleDate || c.DueDate),
          outstanding: Number(c.Amount),
        })),
      ].sort((a, b) => a.date.localeCompare(b.date));

      // Fill oldest bills first up to the advance available.
      let left = available;
      const amounts: Record<string, string> = {};
      const selected = new Set<string>();
      for (const bill of bills) {
        if (left <= 0.009) break;
        const take = round2(Math.min(left, bill.outstanding));
        amounts[bill.key] = take.toFixed(2);
        selected.add(bill.key);
        left = round2(left - take);
      }
      setApply({ ...state, bills, amounts, selected, loading: false });
    } catch (error) {
      setApply(null);
      showError(error, "Failed to load the customer's bills");
    }
  };

  const applyTotal = useMemo(() => {
    if (!apply) return 0;
    return round2(
      apply.bills.filter((b) => apply.selected.has(b.key)).reduce((s, b) => s + (Number(apply.amounts[b.key]) || 0), 0)
    );
  }, [apply]);

  const applyInvalid =
    !apply ||
    applyTotal <= 0 ||
    applyTotal - apply.available > 0.009 ||
    apply.bills.some(
      (b) => apply.selected.has(b.key) && (!(Number(apply.amounts[b.key]) > 0) || Number(apply.amounts[b.key]) - b.outstanding > 0.009)
    );

  const confirmApply = async () => {
    if (!apply || applyInvalid) return;
    setBusy(true);
    try {
      const response = await api.post(`/payments/customer-advances/apply`, {
        businessLineId,
        customerId: apply.customerId,
        date: apply.date,
        items: apply.bills
          .filter((b) => apply.selected.has(b.key))
          .map((b) => ({
            type: b.type,
            creditPaymentId: b.type === "credit" ? b.id : undefined,
            openingBalanceId: b.type === "opening_balance" ? b.id : undefined,
            amount: Number(apply.amounts[b.key]),
          })),
      });
      toast({ title: "Bills paid from advance", description: response.data?.message });
      setApply(null);
      await refreshAll();
    } catch (error) {
      showError(error, "Failed to apply advance");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pr-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-muted-foreground max-w-2xl">
          Money a customer paid before there is a bill. It goes into the Cashbook (or Pending Cheques) now, and is
          used on the customer&apos;s next credit bill automatically, or with <b>Apply</b>. A cheque advance can be used
          once it is realized.
        </p>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={showUsed} onCheckedChange={(c) => setShowUsed(c === true)} />
            Show used up
          </label>
          <Button onClick={openNew}>
            <Plus className="h-4 w-4 mr-1" /> Record advance
          </Button>
        </div>
      </div>

      {totalAvailable > 0 && (
        <div className="text-sm">
          Advance available to use: <b className="tabular-nums">{formatCurrency(totalAvailable)}</b>
        </div>
      )}

      <Table className="border">
        <TableHeader className="bg-gray-50">
          <TableRow>
            <TableHead className="text-black font-bold">Date</TableHead>
            <TableHead className="text-black font-bold">Customer</TableHead>
            <TableHead className="text-black font-bold">Received by</TableHead>
            <TableHead className="text-black font-bold text-right">Amount</TableHead>
            <TableHead className="text-black font-bold text-right">Used</TableHead>
            <TableHead className="text-black font-bold text-right">Left</TableHead>
            <TableHead className="text-black font-bold">Used on</TableHead>
            <TableHead className="text-black font-bold text-center w-36">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell colSpan={8} className="text-center py-6">Loading…</TableCell>
            </TableRow>
          ) : visible.length === 0 ? (
            <TableRow>
              <TableCell colSpan={8} className="text-center py-6 text-muted-foreground">
                No advances{showUsed ? "" : " with money left"}. Use “Record advance” when a customer pays before the bill.
              </TableCell>
            </TableRow>
          ) : (
            visible.map((advance) => {
              const customerAvailable = availableByCustomer.get(advance.CustomerID) ?? 0;
              return (
                <TableRow key={advance.AdvanceID} className={advance.Status !== "ACTIVE" ? "opacity-60" : undefined}>
                  <TableCell className="whitespace-nowrap">{dayString(advance.AdvanceDate)}</TableCell>
                  <TableCell>
                    {advance.CustomerName}
                    {!advance.AutoApply && advance.Status === "ACTIVE" && (
                      <div className="text-[11px] text-muted-foreground">Auto-apply off</div>
                    )}
                  </TableCell>
                  <TableCell>
                    <div>{methodLabel(advance)}</div>
                    {chequeBadge(advance)}
                    {advance.Note && (
                      <div className="text-[11px] text-muted-foreground truncate max-w-[180px]" title={advance.Note}>
                        {advance.Note}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(advance.Amount)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(advance.UsedAmount)}</TableCell>
                  <TableCell className="text-right tabular-nums font-medium">
                    {advance.Status === "ACTIVE" ? formatCurrency(advance.Remaining) : "Cancelled"}
                  </TableCell>
                  <TableCell className="text-xs">
                    {advance.uses.length === 0
                      ? "—"
                      : advance.uses.map((use) => (
                          <div key={use.customerPaymentId}>
                            {dayString(use.paymentDate)} · {use.bills.join(", ")} · {formatCurrency(use.amount)}
                          </div>
                        ))}
                  </TableCell>
                  <TableCell className="text-center">
                    <div className="flex justify-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Apply advance to bills"
                        title={customerAvailable > 0 ? "Pay this customer's bills from the advance" : "Nothing available to use yet"}
                        disabled={customerAvailable <= 0.009}
                        onClick={() => openApply(advance.CustomerID, advance.CustomerName)}
                      >
                        <HandCoins className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Edit advance"
                        title="Edit advance"
                        disabled={advance.Status !== "ACTIVE"}
                        onClick={() => openEdit(advance)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Delete advance"
                        className="hover:bg-red-50 hover:text-red-600"
                        title={advance.canDelete ? "Delete advance" : advance.deleteBlockedReason || ""}
                        disabled={!advance.canDelete}
                        onClick={() => setDeleteTarget(advance)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>

      {/* Record / edit */}
      <Dialog open={form !== null} onOpenChange={(open) => !open && !busy && setForm(null)}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{form?.advance ? "Edit advance" : "Record advance payment"}</DialogTitle>
            <DialogDescription>
              {form?.advance
                ? moneyLocked
                  ? form.advance.editBlockedReason
                  : `Used so far: ${formatCurrency(form.advance.UsedAmount)}. The amount can't go below that.`
                : "Money received before there is a bill. It will clear the customer's next credit bill."}
            </DialogDescription>
          </DialogHeader>
          {form && (
            <div className="space-y-4 py-2">
              <div>
                <Label>Customer</Label>
                {form.advance ? (
                  <div className="text-sm font-medium py-2">{form.advance.CustomerName}</div>
                ) : (
                  <SearchableOptionSelect
                    value={form.customerId}
                    onChange={(value) => setForm({ ...form, customerId: value })}
                    options={customerOptions}
                    placeholder="Select customer"
                    searchPlaceholder="Search customers…"
                  />
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="adv-date">Received on</Label>
                  <Input
                    id="adv-date"
                    type="date"
                    value={form.advanceDate}
                    disabled={moneyLocked}
                    onChange={(e) => setForm({ ...form, advanceDate: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="adv-amount">Amount (Rs.)</Label>
                  <Input
                    id="adv-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.amount}
                    disabled={moneyLocked}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <Label>Paid by</Label>
                <Select
                  value={form.method}
                  disabled={moneyLocked || (form.advance !== null && form.advance.PaymentMethod === "CHEQUE")}
                  onValueChange={(value) => setForm({ ...form, method: value as Method })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CASH">Cash</SelectItem>
                    <SelectItem value="BANK_TRANSFER">Bank transfer / deposit</SelectItem>
                    {(!form.advance || form.advance.PaymentMethod === "CHEQUE") && <SelectItem value="CHEQUE">Cheque</SelectItem>}
                  </SelectContent>
                </Select>
              </div>

              {form.method === "CASH" && (
                <CashBookSelect value={form.cashBookId} disabled={moneyLocked} onChange={(value) => setForm({ ...form, cashBookId: value })} />
              )}

              {form.method === "BANK_TRANSFER" && (
                <div>
                  <Label>Received in account</Label>
                  <BankAccountSelect
                    value={form.bankAccountId}
                    disabled={moneyLocked}
                    onChange={(value) => setForm({ ...form, bankAccountId: value })}
                  />
                </div>
              )}

              {form.method === "CHEQUE" && (
                <div className="rounded-md border p-3 space-y-3">
                  {!form.advance && (
                    <div>
                      <Label className="text-xs">Cheque is</Label>
                      <Select value={form.chequeStage} onValueChange={(value) => setForm({ ...form, chequeStage: value as ChequeStage })}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="in_hand">In hand</SelectItem>
                          <SelectItem value="floating">Already deposited</SelectItem>
                          <SelectItem value="awaiting">Not received yet</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs">Cheque No</Label>
                      <Input
                        value={form.chequeNumber}
                        disabled={moneyLocked}
                        onChange={(e) => setForm({ ...form, chequeNumber: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Cheque date</Label>
                      <Input
                        type="date"
                        value={form.realizeDate}
                        disabled={moneyLocked}
                        onChange={(e) => setForm({ ...form, realizeDate: e.target.value })}
                      />
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs">Bank</Label>
                    <Input value={form.chequeBank} disabled={moneyLocked} onChange={(e) => setForm({ ...form, chequeBank: e.target.value })} />
                  </div>
                  {!form.advance && form.chequeStage === "floating" && (
                    <div>
                      <Label className="text-xs">Deposited to</Label>
                      <BankAccountSelect
                        value={form.depositBankAccountId}
                        onChange={(value) => setForm({ ...form, depositBankAccountId: value })}
                      />
                    </div>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    The cheque appears in Pending Cheques. The advance can be used after it is realized.
                  </p>
                </div>
              )}

              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={form.autoApply} onCheckedChange={(c) => setForm({ ...form, autoApply: c === true })} className="mt-0.5" />
                <span>
                  Use automatically on the next credit bill
                  <span className="block text-[11px] text-muted-foreground">Turn off to apply it by hand only.</span>
                </span>
              </label>

              <div>
                <Label htmlFor="adv-note">Note</Label>
                <Input
                  id="adv-note"
                  value={form.note}
                  maxLength={255}
                  placeholder="Optional"
                  onChange={(e) => setForm({ ...form, note: e.target.value })}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={saveForm} disabled={busy}>
              {busy ? "Saving…" : form?.advance ? "Save changes" : "Record advance"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Apply to bills */}
      <Dialog open={apply !== null} onOpenChange={(open) => !open && !busy && setApply(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Pay bills from advance</DialogTitle>
            <DialogDescription>
              {apply?.customerName} · available {apply ? formatCurrency(apply.available) : ""}. No new Cashbook entry is
              made; the money was recorded when the advance was received.
            </DialogDescription>
          </DialogHeader>
          {apply && (
            <div className="space-y-3">
              <div className="w-48">
                <Label htmlFor="adv-apply-date">Date</Label>
                <Input id="adv-apply-date" type="date" value={apply.date} onChange={(e) => setApply({ ...apply, date: e.target.value })} />
              </div>
              {apply.loading ? (
                <div className="text-sm py-4">Loading bills…</div>
              ) : apply.bills.length === 0 ? (
                <div className="text-sm py-4 text-muted-foreground">
                  No pending bills for this customer. The advance will be used on the next credit bill.
                </div>
              ) : (
                <div className="rounded-md border max-h-64 overflow-y-auto divide-y">
                  {apply.bills.map((bill) => {
                    const checked = apply.selected.has(bill.key);
                    return (
                      <div key={bill.key} className="flex items-center gap-3 px-3 py-2 text-sm">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(c) => {
                            const selected = new Set(apply.selected);
                            const amounts = { ...apply.amounts };
                            if (c === true) {
                              selected.add(bill.key);
                              const used = round2(
                                apply.bills.filter((b) => selected.has(b.key) && b.key !== bill.key).reduce((s, b) => s + (Number(amounts[b.key]) || 0), 0)
                              );
                              amounts[bill.key] = Math.max(0, round2(Math.min(bill.outstanding, apply.available - used))).toFixed(2);
                            } else {
                              selected.delete(bill.key);
                            }
                            setApply({ ...apply, selected, amounts });
                          }}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="truncate">{bill.label}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {bill.date} · due {formatCurrency(bill.outstanding)}
                          </div>
                        </div>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          className="w-32 h-8 text-right"
                          disabled={!checked}
                          value={apply.amounts[bill.key] ?? ""}
                          onChange={(e) => setApply({ ...apply, amounts: { ...apply.amounts, [bill.key]: e.target.value } })}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
              <div className={`text-sm ${applyTotal - apply.available > 0.009 ? "text-red-600" : ""}`}>
                Paying {formatCurrency(applyTotal)} of {formatCurrency(apply.available)} available
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setApply(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={confirmApply} disabled={busy || applyInvalid}>
              {busy ? "Applying…" : "Pay from advance"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && !busy && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this advance?</DialogTitle>
            <DialogDescription>
              {deleteTarget?.CustomerName} · {deleteTarget ? formatCurrency(deleteTarget.Amount) : ""} on{" "}
              {dayString(deleteTarget?.AdvanceDate || null)}.{" "}
              {deleteTarget?.PaymentMethod === "CHEQUE"
                ? "The cheque is removed from Pending Cheques (and its realized line from the Cashbook)."
                : "Its Cashbook line is removed."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={busy}>
              {busy ? "Deleting…" : "Delete advance"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
