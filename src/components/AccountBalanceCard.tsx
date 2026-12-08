"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import axios from "@/lib/api/axios";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface AccountBalance {
  type: "CASH" | "BANK";
  id: number;
  name: string;
  balance: number;
  isDefault?: boolean;
}

interface BalancesResponse {
  totalBankBalance: number;
  totalCashBalance: number;
  accounts: AccountBalance[];
}

const keyOf = (account: Pick<AccountBalance, "type" | "id">) => `${account.type}:${account.id}`;

// Same format as the other dashboard cards.
const formatCurrency = (value: number): string =>
  new Intl.NumberFormat('en-LK', {
    style: 'currency',
    currency: 'LKR',
    maximumFractionDigits: 0,
  }).format(value);

const storageKey = (businessLineId: string | number) => `dashboard-balance-accounts-${businessLineId}`;

function readSaved(businessLineId: string | number): string[] | null {
  try {
    const raw = window.localStorage.getItem(storageKey(businessLineId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : null;
  } catch {
    return null;
  }
}

function writeSaved(businessLineId: string | number, keys: string[]) {
  try {
    window.localStorage.setItem(storageKey(businessLineId), JSON.stringify(keys));
  } catch {
    // Storage blocked — selection just won't be remembered.
  }
}

// Dashboard card: balance of the bank accounts and cash books the user ticks.
// Defaults to all bank accounts (what the card showed before).
export default function AccountBalanceCard({ businessLineId }: { businessLineId?: string | number | null }) {
  const [data, setData] = useState<BalancesResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<Set<string> | null>(null);

  useEffect(() => {
    if (!businessLineId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await axios.get("/cashbook/balances", { params: { businessLineId } });
        if (cancelled) return;
        const payload: BalancesResponse = {
          totalBankBalance: Number(response.data.totalBankBalance ?? response.data.bankBalance ?? 0),
          totalCashBalance: Number(response.data.totalCashBalance ?? response.data.cashBalance ?? 0),
          accounts: (response.data.accounts || []).map((a: AccountBalance) => ({
            ...a,
            balance: Number(a.balance || 0),
          })),
        };
        setData(payload);
        setFailed(false);

        const available = new Set(payload.accounts.map(keyOf));
        const saved = readSaved(businessLineId)?.filter((key) => available.has(key));
        setSelected(
          new Set(
            saved && saved.length > 0
              ? saved
              : payload.accounts.filter((a) => a.type === "BANK").map(keyOf)
          )
        );
      } catch (error) {
        console.error("Error fetching balances:", error);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [businessLineId]);

  const accounts = useMemo(() => data?.accounts ?? [], [data]);
  const bankAccounts = accounts.filter((a) => a.type === "BANK");
  const cashBooks = accounts.filter((a) => a.type === "CASH");

  const { total, label } = useMemo(() => {
    if (!data || !selected) return { total: 0, label: "Bank Balance" };
    const chosen = accounts.filter((a) => selected.has(keyOf(a)));
    const allBanksOnly =
      chosen.length === bankAccounts.length &&
      chosen.every((a) => a.type === "BANK");

    // "All bank accounts" uses the server total, which also counts bank
    // entries whose account was later deleted.
    const sum = allBanksOnly
      ? data.totalBankBalance
      : chosen.reduce((acc, a) => acc + a.balance, 0);

    let text = "Balance";
    if (chosen.length === 0) text = "Balance — nothing selected";
    else if (allBanksOnly) text = "Bank Balance";
    else if (chosen.length === 1) text = `${chosen[0].type === "BANK" ? "Bank" : "Cash"} — ${chosen[0].name}`;
    else if (chosen.every((a) => a.type === "BANK")) text = `Bank Balance — ${chosen.length} accounts`;
    else if (chosen.every((a) => a.type === "CASH")) text = `Cash Balance — ${chosen.length} cash books`;
    else text = `Balance — ${chosen.length} accounts`;

    return { total: sum, label: text };
  }, [data, selected, accounts, bankAccounts.length]);

  const update = (next: Set<string>) => {
    setSelected(next);
    if (businessLineId) writeSaved(businessLineId, [...next]);
  };

  const toggle = (key: string, checked: boolean) => {
    const next = new Set(selected ?? []);
    if (checked) next.add(key);
    else next.delete(key);
    update(next);
  };

  const setGroup = (group: AccountBalance[], checked: boolean) => {
    const next = new Set(selected ?? []);
    group.forEach((a) => (checked ? next.add(keyOf(a)) : next.delete(keyOf(a))));
    update(next);
  };

  const renderGroup = (title: string, group: AccountBalance[]) =>
    group.length === 0 ? null : (
      <div className="py-1">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-xs font-semibold uppercase text-muted-foreground">{title}</span>
          <button
            type="button"
            className="text-xs text-primary hover:underline"
            onClick={() => setGroup(group, !group.every((a) => selected?.has(keyOf(a))))}
          >
            {group.every((a) => selected?.has(keyOf(a))) ? "Clear" : "All"}
          </button>
        </div>
        {group.map((account) => {
          const key = keyOf(account);
          return (
            <label
              key={key}
              className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent cursor-pointer"
            >
              <Checkbox
                checked={selected?.has(key) ?? false}
                onCheckedChange={(checked) => toggle(key, checked === true)}
              />
              <span className="flex-1 truncate">{account.name}</span>
              <span className="tabular-nums text-xs text-muted-foreground">
                {formatCurrency(account.balance)}
              </span>
            </label>
          );
        })}
      </div>
    );

  const loading = !failed && (!data || !selected);

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardContent className="p-3 sm:p-4">
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-auto p-0 text-xs sm:text-sm text-muted-foreground font-normal hover:bg-transparent hover:text-foreground max-w-full"
              disabled={loading || failed}
              title="Choose which accounts to include"
            >
              <span className="truncate">{label}</span>
              <ChevronDown className="h-3.5 w-3.5 ml-1 shrink-0" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-1">
            {renderGroup("Bank accounts", bankAccounts)}
            {renderGroup("Cash books", cashBooks)}
            {accounts.length === 0 && (
              <p className="p-3 text-sm text-muted-foreground">No accounts yet. Add them in Cashbook.</p>
            )}
          </PopoverContent>
        </Popover>
        {loading ? (
          <Skeleton className="h-7 w-24 mt-1" />
        ) : (
          <div className="mt-1 font-bold tabular-nums tracking-tight leading-none whitespace-nowrap overflow-hidden text-ellipsis text-xl sm:text-2xl">
            {failed ? "—" : formatCurrency(total)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
