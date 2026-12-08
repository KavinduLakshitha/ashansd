"use client";

import React, { useEffect, useState } from 'react';
import axios from '@/lib/api/axios';
import { useAuth } from '@/app/auth/auth-context';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export interface CashBookOption {
  CashBookID: number;
  Name: string;
  IsDefault: number | boolean;
}

// Loads the cash books for the logged-in business line.
export function useCashBooks() {
  const { getBusinessLineID } = useAuth();
  const businessLineId = getBusinessLineID();
  const [cashBooks, setCashBooks] = useState<CashBookOption[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!businessLineId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await axios.get('/cashbook/cash-books', { params: { businessLineId } });
        if (!cancelled) setCashBooks(response.data?.data ?? []);
      } catch (error) {
        console.error('Error loading cash books:', error);
        if (!cancelled) setCashBooks([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [businessLineId]);

  return { cashBooks, loading };
}

interface CashBookSelectProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}

// Shows nothing when there is only the main cash book, so single-company
// setups see no change. Empty value = main cash book.
export default function CashBookSelect({ value, onChange, disabled, className }: CashBookSelectProps) {
  const { cashBooks, loading } = useCashBooks();

  if (loading || cashBooks.length < 2) return null;

  const mainId = String(cashBooks.find((book) => Number(book.IsDefault))?.CashBookID ?? '');

  return (
    <div>
      <label className="text-sm font-medium leading-none">Cash book</label>
      <Select value={value || mainId || undefined} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger className={className}>
          <SelectValue placeholder="Select cash book" />
        </SelectTrigger>
        <SelectContent>
          {cashBooks.map((book) => (
            <SelectItem key={book.CashBookID} value={String(book.CashBookID)}>
              {book.Name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
