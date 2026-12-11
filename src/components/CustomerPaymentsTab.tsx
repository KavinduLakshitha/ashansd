"use client";

import { useCallback, useEffect, useState } from "react";
import { format, subDays } from "date-fns";
import { AxiosError } from "axios";
import { Pencil, Trash2 } from "lucide-react";
import api from "@/lib/api/axios";
import { useToast } from "@/hooks/use-toast";
import BankAccountSelect from "@/components/BankAccountSelect";
import CashBookSelect from "@/components/CashBookSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

interface PaymentItem {
  type: "credit" | "opening_balance";
  label: string;
  appliedAmount: number;
  fullySettled: boolean;
}

interface PaymentCheque {
  ChequePaymentID: number;
  ChequeNumber: string | null;
  Bank: string | null;
  RealizeDate: string | null;
  Amount: number | string;
  Status: string;
  DepositedDate: string | null;
}

interface CustomerPayment {
  CustomerPaymentID: number;
  CustomerID: number;
  CustomerName: string;
  PaymentDate: string;
  PaymentMethod: "CASH" | "BANK_TRANSFER" | "CHEQUE" | "ADVANCE";
  Amount: number;
  BankAccountID: number | null;
  BankAccountName: string | null;
  CashBookID: number | null;
  CashBookName: string | null;
  Note: string | null;
  CreatedByName: string | null;
  items: PaymentItem[];
  cheques: PaymentCheque[];
  canEdit: boolean;
  editBlockedReason: string | null;
  canDelete: boolean;
  deleteBlockedReason: string | null;
}

interface EditState {
  payment: CustomerPayment;
  paymentDate: string;
  paymentMethod: "CASH" | "BANK_TRANSFER" | "CHEQUE" | "ADVANCE";
  bankAccountId: string;
  cashBookId: string;
  note: string;
  cheques: { chequePaymentId: number; chequeNumber: string; bank: string; realizeDate: string }[];
}

const formatCurrency = (amount: number) =>
  `Rs. ${Number(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const dayString = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) : format(date, "yyyy-MM-dd");
};

const methodLabel = (payment: CustomerPayment) => {
  if (payment.PaymentMethod === "BANK_TRANSFER") {
    return `Bank${payment.BankAccountName ? ` — ${payment.BankAccountName}` : ""}`;
  }
  if (payment.PaymentMethod === "CHEQUE") return "Cheque";
  if (payment.PaymentMethod === "ADVANCE") return "From advance";
  return `Cash${payment.CashBookName ? ` — ${payment.CashBookName}` : ""}`;
};

interface CustomerPaymentsTabProps {
  businessLineId: number | string | null | undefined;
  customerIds: number[];
  // Called after an edit or delete so the pending lists refresh.
  onChanged: () => void | Promise<void>;
  // Bump to reload (e.g. after a new settlement).
  refreshKey?: number;
}

// Payments received from customers, with edit and delete.
export default function CustomerPaymentsTab({
  businessLineId,
  customerIds,
  onChanged,
  refreshKey = 0,
}: CustomerPaymentsTabProps) {
  const { toast } = useToast();
  const [startDate, setStartDate] = useState(format(subDays(new Date(), 30), "yyyy-MM-dd"));
  const [endDate, setEndDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [payments, setPayments] = useState<CustomerPayment[]>([]);
  const [loading, setLoading] = useState(false);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomerPayment | null>(null);
  const [busy, setBusy] = useState(false);

  const customerKey = customerIds.join(",");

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

  const load = useCallback(async () => {
    if (!businessLineId) return;
    setLoading(true);
    try {
      const response = await api.get(`/payments/customer-payments/${businessLineId}`, {
        params: {
          customerIds: customerKey || undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
        },
      });
      setPayments(response.data.data || []);
    } catch (error) {
      showError(error, "Failed to load payments");
    } finally {
      setLoading(false);
    }
  }, [businessLineId, customerKey, startDate, endDate, showError]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load, refreshKey]);

  const openEdit = (payment: CustomerPayment) => {
    setEdit({
      payment,
      paymentDate: dayString(payment.PaymentDate),
      paymentMethod: payment.PaymentMethod,
      bankAccountId: payment.BankAccountID ? String(payment.BankAccountID) : "",
      cashBookId: payment.CashBookID ? String(payment.CashBookID) : "",
      note: payment.Note || "",
      cheques: payment.cheques.map((c) => ({
        chequePaymentId: c.ChequePaymentID,
        chequeNumber: c.ChequeNumber || "",
        bank: c.Bank || "",
        realizeDate: dayString(c.RealizeDate),
      })),
    });
  };

  const saveEdit = async () => {
    if (!edit) return;
    if (edit.paymentMethod === "BANK_TRANSFER" && !edit.bankAccountId) {
      toast({ title: "Bank account required", description: "Select the bank account.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      await api.put(`/payments/customer-payments/${edit.payment.CustomerPaymentID}`, {
        businessLineId,
        paymentDate: edit.paymentDate,
        paymentMethod: edit.paymentMethod,
        bankAccountId: edit.paymentMethod === "BANK_TRANSFER" ? Number(edit.bankAccountId) : undefined,
        cashBookId: edit.paymentMethod === "CASH" ? edit.cashBookId : undefined,
        note: edit.note,
        cheques: edit.paymentMethod === "CHEQUE" ? edit.cheques : undefined,
      });
      toast({ title: "Payment updated", description: "Cash book and reports now show the change." });
      setEdit(null);
      await load();
      await onChanged();
    } catch (error) {
      showError(error, "Failed to update payment");
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const response = await api.delete(`/payments/customer-payments/${deleteTarget.CustomerPaymentID}`, {
        params: { businessLineId },
      });
      toast({ title: "Payment deleted", description: response.data?.message });
      setDeleteTarget(null);
      await load();
      await onChanged();
    } catch (error) {
      showError(error, "Failed to delete payment");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pr-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-muted-foreground max-w-xl">
          Payments received from customers. Edit to fix the date, account or cheque details. To fix the
          amount or the bills paid, delete the payment (the bills go back to pending) and settle again.
        </p>
        <div className="flex items-end gap-2">
          <div>
            <Label className="text-xs" htmlFor="cp-from">From</Label>
            <Input id="cp-from" type="date" className="w-[150px]" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs" htmlFor="cp-to">To</Label>
            <Input id="cp-to" type="date" className="w-[150px]" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>
      </div>

      <Table className="border">
        <TableHeader className="bg-gray-50">
          <TableRow>
            <TableHead className="text-black font-bold">Date</TableHead>
            <TableHead className="text-black font-bold">Customer</TableHead>
            <TableHead className="text-black font-bold">Method</TableHead>
            <TableHead className="text-black font-bold">Bills paid</TableHead>
            <TableHead className="text-black font-bold text-right">Amount</TableHead>
            <TableHead className="text-black font-bold">Note</TableHead>
            <TableHead className="text-black font-bold text-center w-28">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell colSpan={7} className="text-center py-6">Loading…</TableCell>
            </TableRow>
          ) : payments.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="text-center py-6 text-muted-foreground">
                No payments in this period. Payments entered before this update are not listed here.
              </TableCell>
            </TableRow>
          ) : (
            payments.map((payment) => (
              <TableRow key={payment.CustomerPaymentID}>
                <TableCell className="whitespace-nowrap">{dayString(payment.PaymentDate)}</TableCell>
                <TableCell>{payment.CustomerName}</TableCell>
                <TableCell>
                  {methodLabel(payment)}
                  {payment.cheques.map((c) => (
                    <div key={c.ChequePaymentID} className="text-xs text-muted-foreground">
                      #{c.ChequeNumber} · {c.Bank} ·{" "}
                      <Badge variant="outline" className="text-[10px] px-1 py-0">
                        {c.Status === "PENDING" ? (c.DepositedDate ? "floating" : "in hand") : c.Status.toLowerCase()}
                      </Badge>
                    </div>
                  ))}
                </TableCell>
                <TableCell className="text-xs">
                  {payment.items.map((item, index) => (
                    <div key={index}>
                      {item.label} · {formatCurrency(item.appliedAmount)}
                      {!item.fullySettled && <span className="text-muted-foreground"> (part)</span>}
                    </div>
                  ))}
                </TableCell>
                <TableCell className="text-right tabular-nums font-medium">{formatCurrency(payment.Amount)}</TableCell>
                <TableCell className="text-xs max-w-[160px] truncate" title={payment.Note || ""}>
                  {payment.Note || "—"}
                </TableCell>
                <TableCell className="text-center">
                  <div className="flex justify-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Edit payment"
                      title={payment.canEdit ? "Edit payment" : payment.editBlockedReason || ""}
                      disabled={!payment.canEdit}
                      onClick={() => openEdit(payment)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Delete payment"
                      className="hover:bg-red-50 hover:text-red-600"
                      title={payment.canDelete ? "Delete payment" : payment.deleteBlockedReason || ""}
                      disabled={!payment.canDelete}
                      onClick={() => setDeleteTarget(payment)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {/* Edit */}
      <Dialog open={edit !== null} onOpenChange={(open) => !open && !busy && setEdit(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit payment</DialogTitle>
            <DialogDescription>
              {edit?.payment.CustomerName} · {edit ? formatCurrency(edit.payment.Amount) : ""}. To change the
              amount, delete this payment and settle again.
            </DialogDescription>
          </DialogHeader>
          {edit && (
            <div className="space-y-4 py-2">
              <div>
                <Label htmlFor="cp-edit-date">Payment received on</Label>
                <Input
                  id="cp-edit-date"
                  type="date"
                  value={edit.paymentDate}
                  onChange={(e) => setEdit({ ...edit, paymentDate: e.target.value })}
                />
              </div>

              {edit.payment.PaymentMethod !== "CHEQUE" && edit.payment.PaymentMethod !== "ADVANCE" && (
                <div>
                  <Label>Paid by</Label>
                  <Select
                    value={edit.paymentMethod}
                    onValueChange={(value) => setEdit({ ...edit, paymentMethod: value as EditState["paymentMethod"] })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="CASH">Cash</SelectItem>
                      <SelectItem value="BANK_TRANSFER">Bank account</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              {edit.paymentMethod === "CASH" && (
                <CashBookSelect value={edit.cashBookId} onChange={(value) => setEdit({ ...edit, cashBookId: value })} />
              )}

              {edit.paymentMethod === "BANK_TRANSFER" && (
                <div>
                  <Label>Received in account</Label>
                  <BankAccountSelect
                    value={edit.bankAccountId}
                    onChange={(value) => setEdit({ ...edit, bankAccountId: value })}
                  />
                </div>
              )}

              {edit.paymentMethod === "CHEQUE" &&
                edit.cheques.map((cheque, index) => (
                  <div key={cheque.chequePaymentId} className="rounded-md border p-3 space-y-2">
                    <div className="text-xs font-medium text-muted-foreground">Cheque {index + 1}</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs">Cheque No</Label>
                        <Input
                          value={cheque.chequeNumber}
                          onChange={(e) => {
                            const cheques = [...edit.cheques];
                            cheques[index] = { ...cheque, chequeNumber: e.target.value };
                            setEdit({ ...edit, cheques });
                          }}
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Cheque date</Label>
                        <Input
                          type="date"
                          value={cheque.realizeDate}
                          onChange={(e) => {
                            const cheques = [...edit.cheques];
                            cheques[index] = { ...cheque, realizeDate: e.target.value };
                            setEdit({ ...edit, cheques });
                          }}
                        />
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs">Bank</Label>
                      <Input
                        value={cheque.bank}
                        onChange={(e) => {
                          const cheques = [...edit.cheques];
                          cheques[index] = { ...cheque, bank: e.target.value };
                          setEdit({ ...edit, cheques });
                        }}
                      />
                    </div>
                  </div>
                ))}

              <div>
                <Label htmlFor="cp-edit-note">Note</Label>
                <Input
                  id="cp-edit-note"
                  value={edit.note}
                  maxLength={255}
                  placeholder="Optional"
                  onChange={(e) => setEdit({ ...edit, note: e.target.value })}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={saveEdit} disabled={busy || !edit?.paymentDate}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && !busy && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this payment?</DialogTitle>
            <DialogDescription>
              {deleteTarget?.CustomerName} · {deleteTarget ? formatCurrency(deleteTarget.Amount) : ""} on{" "}
              {dayString(deleteTarget?.PaymentDate || null)}. The bills below go back to pending with their
              full amount
              {deleteTarget?.cheques.length ? ", the cheque is removed" : ""}
              {deleteTarget?.PaymentMethod === "ADVANCE"
                ? " and the amount goes back on the customer's advance."
                : " and the cash book line is removed."}
              This cannot be undone, but you can settle again.
            </DialogDescription>
          </DialogHeader>
          {deleteTarget && (
            <div className="rounded-md border text-sm divide-y max-h-48 overflow-y-auto">
              {deleteTarget.items.map((item, index) => (
                <div key={index} className="flex justify-between px-3 py-1.5">
                  <span>{item.label}</span>
                  <span className="tabular-nums">{formatCurrency(item.appliedAmount)}</span>
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={busy}>
              {busy ? "Deleting…" : "Delete payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
