"use client";

import { useMemo, useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import { AxiosError } from "axios";
import api from "@/lib/api/axios";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export interface CategoryItem {
  ExpenseCategoryID: number;
  Name: string;
  ParentCategoryID?: number | null;
  ParentName?: string | null;
  Kind?: "EXPENSE" | "INCOME";
}

interface ManageCategoriesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  businessLineId: number | string | null | undefined;
  expenseCategories: CategoryItem[];
  incomeCategories: CategoryItem[];
  onChanged: () => void | Promise<void>;
  onAddNew: (kind: "EXPENSE" | "INCOME") => void;
}

// Rename expense and income categories (and their subcategories).
export default function ManageCategoriesDialog({
  open,
  onOpenChange,
  businessLineId,
  expenseCategories,
  incomeCategories,
  onChanged,
  onAddNew,
}: ManageCategoriesDialogProps) {
  const { toast } = useToast();
  const [tab, setTab] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [filter, setFilter] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [saving, setSaving] = useState(false);

  const list = tab === "EXPENSE" ? expenseCategories : incomeCategories;

  const filtered = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return list;
    return list.filter((cat) =>
      `${cat.ParentName || ""} ${cat.Name}`.toLowerCase().includes(query)
    );
  }, [list, filter]);

  const handleRename = async (categoryId: number) => {
    const name = editName.trim();
    if (!name || !businessLineId) return;
    setSaving(true);
    try {
      await api.put(`/cashbook/expense-categories/${categoryId}`, { businessLineId, name });
      setEditingId(null);
      toast({ title: "Category renamed", description: `Now called "${name}". Past entries show the new name.` });
      await onChanged();
    } catch (error) {
      const axiosError = error as AxiosError<{ message?: string }>;
      toast({
        title: "Error",
        description: axiosError.response?.data?.message || "Failed to rename category",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const renderList = () => (
    <div className="rounded-md border max-h-[50vh] overflow-y-auto divide-y">
      {filtered.length === 0 ? (
        <p className="p-4 text-sm text-center text-muted-foreground">
          {list.length === 0 ? "No categories yet" : "No categories match your search"}
        </p>
      ) : (
        filtered.map((cat) => {
          const editing = editingId === cat.ExpenseCategoryID;
          return (
            <div
              key={cat.ExpenseCategoryID}
              className={`flex items-center gap-2 px-3 py-2 ${cat.ParentCategoryID ? "pl-8" : ""}`}
            >
              {editing ? (
                <>
                  <Input
                    autoFocus
                    className="h-8 flex-1"
                    value={editName}
                    maxLength={100}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleRename(cat.ExpenseCategoryID);
                      }
                      if (e.key === "Escape") setEditingId(null);
                    }}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Save name"
                    disabled={saving || !editName.trim()}
                    onClick={() => handleRename(cat.ExpenseCategoryID)}
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                  <Button size="sm" variant="ghost" aria-label="Cancel" onClick={() => setEditingId(null)}>
                    <X className="h-4 w-4" />
                  </Button>
                </>
              ) : (
                <>
                  <span className="flex-1 text-sm">
                    {cat.ParentCategoryID ? (
                      <span className="text-muted-foreground">{cat.ParentName} › </span>
                    ) : null}
                    {cat.Name}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Rename ${cat.Name}`}
                    onClick={() => {
                      setEditingId(cat.ExpenseCategoryID);
                      setEditName(cat.Name);
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </>
              )}
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setEditingId(null);
          setFilter("");
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Categories</DialogTitle>
          <DialogDescription>
            Rename expense and income categories. Renaming keeps all past entries under the category.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(value) => {
            setTab(value as "EXPENSE" | "INCOME");
            setEditingId(null);
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="EXPENSE">Expense ({expenseCategories.length})</TabsTrigger>
              <TabsTrigger value="INCOME">Income ({incomeCategories.length})</TabsTrigger>
            </TabsList>
            <Button size="sm" variant="outline" onClick={() => onAddNew(tab)}>
              + New {tab === "EXPENSE" ? "expense" : "income"} category
            </Button>
          </div>
          <Input
            className="mt-3"
            placeholder="Search categories..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <TabsContent value="EXPENSE" className="mt-3">
            {renderList()}
          </TabsContent>
          <TabsContent value="INCOME" className="mt-3">
            {renderList()}
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
