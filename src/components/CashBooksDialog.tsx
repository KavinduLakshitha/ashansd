"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2, Check, X } from "lucide-react";
import { AxiosError } from "axios";
import api from "@/lib/api/axios";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface CashBook {
  CashBookID: number;
  BusinessLineID?: number;
  Name: string;
  Description?: string | null;
  IsDefault: number | boolean;
  IsActive?: number | boolean;
}

interface CashBooksDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  businessLineId: number | string | null | undefined;
  cashBooks: CashBook[];
  balances?: Record<number, number>;
  onChanged: () => void | Promise<void>;
}

const formatCurrency = (amount: number) =>
  `Rs. ${Number(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

// Add, rename and remove cash books (one per inter-company).
export default function CashBooksDialog({
  open,
  onOpenChange,
  businessLineId,
  cashBooks,
  balances,
  onChanged,
}: CashBooksDialogProps) {
  const { toast } = useToast();
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);

  const showError = (error: unknown, fallback: string) => {
    const axiosError = error as AxiosError<{ message?: string }>;
    toast({
      title: "Error",
      description: axiosError.response?.data?.message || fallback,
      variant: "destructive",
    });
  };

  const handleCreate = async () => {
    const name = newName.trim();
    if (!name || !businessLineId) return;
    setCreating(true);
    try {
      await api.post("/cashbook/cash-books", { businessLineId, name });
      setNewName("");
      toast({ title: "Cash book added", description: `"${name}" is ready to use.` });
      await onChanged();
    } catch (error) {
      showError(error, "Failed to add cash book");
    } finally {
      setCreating(false);
    }
  };

  const handleRename = async (cashBookId: number) => {
    const name = editName.trim();
    if (!name || !businessLineId) return;
    setBusyId(cashBookId);
    try {
      await api.put(`/cashbook/cash-books/${cashBookId}`, { businessLineId, name });
      setEditingId(null);
      toast({ title: "Cash book renamed" });
      await onChanged();
    } catch (error) {
      showError(error, "Failed to rename cash book");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (book: CashBook) => {
    if (!businessLineId) return;
    setBusyId(book.CashBookID);
    try {
      await api.delete(`/cashbook/cash-books/${book.CashBookID}`, {
        params: { businessLineId },
      });
      toast({ title: "Cash book deleted" });
      await onChanged();
    } catch (error) {
      showError(error, "Failed to delete cash book");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Cash books</DialogTitle>
          <DialogDescription>
            Keep a separate cash book for each inter-company. Move cash between them with
            Transfer → Cash → Cash. Sales and settlements paid in cash go to the main cash book
            unless you pick another.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2 items-end">
          <div className="flex-1">
            <Label htmlFor="new-cash-book">New cash book</Label>
            <Input
              id="new-cash-book"
              value={newName}
              maxLength={100}
              placeholder="e.g. Company B Cash"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleCreate();
                }
              }}
            />
          </div>
          <Button onClick={handleCreate} disabled={creating || !newName.trim()}>
            <Plus className="h-4 w-4 mr-1" />
            {creating ? "Adding..." : "Add"}
          </Button>
        </div>

        <div className="rounded-md border max-h-[50vh] overflow-y-auto">
          <Table>
            <TableHeader className="bg-gray-50">
              <TableRow>
                <TableHead className="font-bold text-black">Name</TableHead>
                {balances && (
                  <TableHead className="font-bold text-black text-right">Balance</TableHead>
                )}
                <TableHead className="font-bold text-black text-right w-32">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cashBooks.map((book) => {
                const isDefault = Boolean(Number(book.IsDefault));
                const editing = editingId === book.CashBookID;
                return (
                  <TableRow key={book.CashBookID}>
                    <TableCell>
                      {editing ? (
                        <Input
                          autoFocus
                          value={editName}
                          maxLength={100}
                          className="h-8"
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleRename(book.CashBookID);
                            }
                            if (e.key === "Escape") setEditingId(null);
                          }}
                        />
                      ) : (
                        <span className="flex items-center gap-2">
                          {book.Name}
                          {isDefault && <Badge variant="secondary">Main</Badge>}
                        </span>
                      )}
                    </TableCell>
                    {balances && (
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(balances[book.CashBookID] ?? 0)}
                      </TableCell>
                    )}
                    <TableCell className="text-right">
                      {editing ? (
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label="Save name"
                            disabled={busyId === book.CashBookID || !editName.trim()}
                            onClick={() => handleRename(book.CashBookID)}
                          >
                            <Check className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label="Cancel"
                            onClick={() => setEditingId(null)}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      ) : (
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Rename ${book.Name}`}
                            onClick={() => {
                              setEditingId(book.CashBookID);
                              setEditName(book.Name);
                            }}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          {!isDefault && (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Delete ${book.Name}`}
                              className="hover:bg-red-50 hover:text-red-600"
                              disabled={busyId === book.CashBookID}
                              onClick={() => handleDelete(book)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
