"use client"

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableHead, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { 
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from '../auth/auth-context';
import axios from '@/lib/api/axios';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePickerWithRange } from '@/components/DateRange';
import BankAccountSelect from '@/components/BankAccountSelect';
import CashBookSelect from '@/components/CashBookSelect';
import CustomerPaymentsTab from '@/components/CustomerPaymentsTab';
import CustomerAdvancesTab from '@/components/CustomerAdvancesTab';
import { format } from 'date-fns';
import { AxiosError } from 'axios';
import { toast } from '@/hooks/use-toast';
import CustomCreditSettlementDialog from '@/components/CustomCreditSettlement';
import CreditBalanceReportDialog from '@/components/CreditBalanceReportDialog';
import { Trash2, AlertTriangle, FileDown, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Cheque {
  ChequePaymentID: string | number;
  ChequeNumber: string;
  Bank: string;
  RealizeDate: string;
  ReceivedDate?: string | null;
  DepositedDate?: string | null;
  DepositBankAccountID?: number | null;
  DepositBankAccountName?: string | null;
  Amount: number;
  CustomerName: string;
  CustomerID: number;
  CreditLimit: number;
  SaleID: number;
  // Set when the cheque was given as an advance payment (no bill yet).
  AdvanceID?: number | null;
}

interface Credit {
  CreditPaymentID: string | number;
  DueDate: string;
  Amount: number;
  CustomerName: string;
  CustomerID: number;
  CreditLimit: number;
  SaleID: number;
  SaleDate?: string;
}

interface OpeningBalance {
  OpeningBalanceID: number;
  Amount: number;
  BalanceDate: string;
  Status: string;
  CustomerName: string;
  CustomerID: number;
  CreditLimit: number;
  ReferenceID: string;
}

interface PaymentState {
  pendingCheques: Cheque[];
  pendingCredits: Credit[];
  pendingOpeningBalances: OpeningBalance[];
  realizedCheques: Cheque[];
  settledCredits: Credit[];
}

interface Customer {
  CustomerID: number;
  CustomerName: string;
  Balance?: number;
}

interface ConfirmDialogState {
  isOpen: boolean;
  type: 'realize' | 'bounce' | 'settle' | 'settle_opening_balance' | 'delete_cheque' | 'delete_credit' | 'delete_opening_balance' | null;
  paymentId: string | number | null;
  title: string;
  description: string;
  paymentDetails?: {
    customerName?: string;
    amount?: number;
    chequeNumber?: string;
    bank?: string;
    dueDate?: string;
  };
}

type PendingCreditRow =
  | {
      kind: 'credit';
      credit: Credit;
      displayAmount: number;
      includedOpeningBalance?: OpeningBalance;
    }
  | {
      kind: 'opening_balance';
      openingBalance: OpeningBalance;
      displayAmount: number;
    };

const formatCurrency = (amount: number) =>
  `Rs. ${Number(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const buildPendingCreditRows = (
  credits: Credit[],
  openingBalances: OpeningBalance[]
): PendingCreditRow[] => {
  const openingBalanceByCustomer = new Map(
    openingBalances.map((openingBalance) => [openingBalance.CustomerID, openingBalance])
  );
  const customersWithCredits = new Set(credits.map((credit) => credit.CustomerID));
  const mergedOpeningBalanceCustomers = new Set<number>();
  const rows: PendingCreditRow[] = [];

  for (const credit of credits) {
    const openingBalance = openingBalanceByCustomer.get(credit.CustomerID);
    let includedOpeningBalance: OpeningBalance | undefined;
    let displayAmount = Number(credit.Amount);

    if (openingBalance && !mergedOpeningBalanceCustomers.has(credit.CustomerID)) {
      includedOpeningBalance = openingBalance;
      displayAmount += Number(openingBalance.Amount);
      mergedOpeningBalanceCustomers.add(credit.CustomerID);
    }

    rows.push({
      kind: 'credit',
      credit,
      displayAmount,
      includedOpeningBalance,
    });
  }

  for (const openingBalance of openingBalances) {
    if (!customersWithCredits.has(openingBalance.CustomerID)) {
      rows.push({
        kind: 'opening_balance',
        openingBalance,
        displayAmount: Number(openingBalance.Amount),
      });
    }
  }

  return rows;
};

interface MarkDepositedDialogState {
  isOpen: boolean;
  cheques: Cheque[];
  depositedDate: string;
  bankAccountId: string;
}

interface RealizeDialogState {
  isOpen: boolean;
  cheques: Cheque[];
  realizedDate: string;
}

const sumChequeAmounts = (cheques: Cheque[]) =>
  cheques.reduce((sum, cheque) => sum + Number(cheque.Amount || 0), 0);

type SettleMethod = 'CASH' | 'BANK_TRANSFER' | 'CHEQUE';

interface SettleCreditDialogState {
  isOpen: boolean;
  credit: Credit | null;
  method: SettleMethod | '';
  paymentDate: string;
  bankAccountId: string;
  cashBookId: string;
  chequeNumber: string;
  chequeDate: string;
  chequeBank: string;
}

const emptySettleCreditDialog: SettleCreditDialogState = {
  isOpen: false,
  credit: null,
  method: '',
  paymentDate: '',
  bankAccountId: '',
  cashBookId: '',
  chequeNumber: '',
  chequeDate: '',
  chequeBank: '',
};

const PaymentManagement = () => {
  const { user, getBusinessLineID } = useAuth();
  // Everything the server returned; `pendingPayments` below is this filtered by the selected customers
  const [allPendingPayments, setPendingPayments] = useState<PaymentState>({ 
    pendingCheques: [], 
    pendingCredits: [],
    pendingOpeningBalances: [],
    realizedCheques: [],
    settledCredits: []
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [processingIds, setProcessingIds] = useState<Set<string | number>>(new Set());
  // Selected cheques for bulk deposit / realize
  const [selectedInHandIds, setSelectedInHandIds] = useState<Set<string | number>>(new Set());
  const [selectedFloatingIds, setSelectedFloatingIds] = useState<Set<string | number>>(new Set());
  const [customers, setCustomers] = useState<Customer[]>([]);
  // Multi-select customer filter. Empty = all customers.
  const [selectedCustomers, setSelectedCustomers] = useState<number[]>([]);
  const [customerOutstanding, setCustomerOutstanding] = useState<number | null>(null);
  const [customerFilterOpen, setCustomerFilterOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  // Outstanding per customer (credits + cheques + opening balances, no date filter); loaded when Hide Zero Balance is on
  const [customerBalances, setCustomerBalances] = useState<Map<number, number> | null>(null);

  const pendingPayments = useMemo<PaymentState>(() => {
    if (selectedCustomers.length === 0) return allPendingPayments;
    const wanted = new Set(selectedCustomers);
    const keep = <T extends { CustomerID: number }>(rows: T[]) => rows.filter((row) => wanted.has(Number(row.CustomerID)));
    return {
      pendingCheques: keep(allPendingPayments.pendingCheques),
      pendingCredits: keep(allPendingPayments.pendingCredits),
      pendingOpeningBalances: keep(allPendingPayments.pendingOpeningBalances),
      realizedCheques: keep(allPendingPayments.realizedCheques),
      settledCredits: keep(allPendingPayments.settledCredits),
    };
  }, [allPendingPayments, selectedCustomers]);
  
  const [dateFilterMode, setDateFilterMode] = useState<'range' | 'upTo' | 'on'>('range');
  const [upToDate, setUpToDate] = useState(new Date());
  const [saleUpToDate, setSaleUpToDate] = useState(new Date());
  const [dueOnDate, setDueOnDate] = useState(new Date());
  const [saleOnDate, setSaleOnDate] = useState(new Date());

  const [dueDateRange, setDueDateRange] = useState({
    from: new Date(new Date().setDate(new Date().getDate() - 30)),
    to: new Date()
  });
  
  const [saleDateRange, setSaleDateRange] = useState({
    from: new Date(new Date().setDate(new Date().getDate() - 30)),
    to: new Date()
  });
  
  const [activeDateFilter, setActiveDateFilter] = useState<'due' | 'sale'>('sale');
  const [customSettlementOpen, setCustomSettlementOpen] = useState(false);
  const [creditReportOpen, setCreditReportOpen] = useState(false);
  // Off by default: the dropdown lists every customer until this is switched on
  const [hideZeroBalance, setHideZeroBalance] = useState(false);

  const pendingCreditRows = useMemo(
    () =>
      buildPendingCreditRows(
        pendingPayments.pendingCredits,
        pendingPayments.pendingOpeningBalances
      ),
    [pendingPayments.pendingCredits, pendingPayments.pendingOpeningBalances]
  );

  const toggleChequeSelection = (
    setter: React.Dispatch<React.SetStateAction<Set<string | number>>>,
    id: string | number,
    checked: boolean
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const { inHandCheques, floatingCheques } = useMemo(() => {
    const inHand: Cheque[] = [];
    const floating: Cheque[] = [];

    for (const cheque of pendingPayments.pendingCheques) {
      if (cheque.DepositedDate) {
        floating.push(cheque);
      } else {
        inHand.push(cheque);
      }
    }

    return {
      inHandCheques: inHand,
      floatingCheques: floating,
    };
  }, [pendingPayments.pendingCheques]);

  const chequeOnHandTotal = useMemo(
    () => inHandCheques.reduce((sum, cheque) => sum + Number(cheque.Amount || 0), 0),
    [inHandCheques]
  );

  // Drop selections for cheques that are no longer in the list (after reload)
  const selectedInHandCheques = useMemo(
    () => inHandCheques.filter((cheque) => selectedInHandIds.has(cheque.ChequePaymentID)),
    [inHandCheques, selectedInHandIds]
  );
  const selectedFloatingCheques = useMemo(
    () => floatingCheques.filter((cheque) => selectedFloatingIds.has(cheque.ChequePaymentID)),
    [floatingCheques, selectedFloatingIds]
  );

  const floatingChequeTotal = useMemo(
    () => floatingCheques.reduce((sum, cheque) => sum + Number(cheque.Amount || 0), 0),
    [floatingCheques]
  );

  const totalCreditAmount = useMemo(() => {
    const creditsTotal = pendingPayments.pendingCredits.reduce(
      (sum, credit) => sum + Number(credit.Amount || 0),
      0
    );
    const openingTotal = pendingPayments.pendingOpeningBalances.reduce(
      (sum, openingBalance) => sum + Number(openingBalance.Amount || 0),
      0
    );

    return creditsTotal + openingTotal;
  }, [pendingPayments.pendingCredits, pendingPayments.pendingOpeningBalances]);

  const totalChequeAmount = useMemo(
    () =>
      pendingPayments.pendingCheques.reduce(
        (sum, cheque) => sum + Number(cheque.Amount || 0),
        0
      ),
    [pendingPayments.pendingCheques]
  );

  // Remaining credit after cash, in-hand cheques, and floating (deposited) cheques.
  // Settled cash is already excluded from pending credits.
  const creditBalance = totalCreditAmount;

  // State for confirmation dialog
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>({
    isOpen: false,
    type: null,
    paymentId: null,
    title: '',
    description: ''
  });

  const [settleCreditDialog, setSettleCreditDialog] = useState<SettleCreditDialogState>(emptySettleCreditDialog);
  const [settlingCredit, setSettlingCredit] = useState(false);

  const [markDepositedDialog, setMarkDepositedDialog] = useState<MarkDepositedDialogState>({
    isOpen: false,
    cheques: [],
    depositedDate: format(new Date(), 'yyyy-MM-dd'),
    bankAccountId: '',
  });
  const [realizeDialog, setRealizeDialog] = useState<RealizeDialogState>({
    isOpen: false,
    cheques: [],
    realizedDate: format(new Date(), 'yyyy-MM-dd'),
  });
  const [chequeActionBusy, setChequeActionBusy] = useState(false);
  // Keep the open tab when the list reloads after an action
  const [activeTab, setActiveTab] = useState<'credit' | 'cheques' | 'payments' | 'advances'>('credit');
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  const fetchCustomers = useCallback(async () => {
    try {
      const businessLineId = getBusinessLineID();
      const response = await axios.get(`${process.env.NEXT_PUBLIC_API_URL}/payments/customers/${businessLineId}`);
      setCustomers(response.data);
    } catch (err: unknown) {
      console.error('Error fetching customers:', err);
    }
  }, [getBusinessLineID]);
  
  const fetchPendingPayments = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const businessLineId = getBusinessLineID();
      
      const params = new URLSearchParams();
      // One customer: let the server filter. Several: load all and filter on the page.
      if (selectedCustomers.length === 1) {
          params.append('customerId', String(selectedCustomers[0]));
      }
      
      // const dateRange = activeDateFilter === 'due' ? dueDateRange : saleDateRange;
      
      // if (dateRange.from) {
      //   if (activeDateFilter === 'due') {
      //     params.append('startDate', format(dateRange.from, 'yyyy-MM-dd'));
      //   } else {
      //     params.append('saleStartDate', format(dateRange.from, 'yyyy-MM-dd'));
      //   }
      // }
      
      // if (dateRange.to) {
      //   if (activeDateFilter === 'due') {
      //     params.append('endDate', format(dateRange.to, 'yyyy-MM-dd'));
      //   } else {
      //     params.append('saleEndDate', format(dateRange.to, 'yyyy-MM-dd'));
      //   }
      // }

      const dateRange = activeDateFilter === 'due' ? dueDateRange : saleDateRange;
      const currentUpToDate = activeDateFilter === 'due' ? upToDate : saleUpToDate;
      const currentOnDate = activeDateFilter === 'due' ? dueOnDate : saleOnDate;

      if (dateFilterMode === 'range') {
        if (dateRange.from) {
          if (activeDateFilter === 'due') {
            params.append('startDate', format(dateRange.from, 'yyyy-MM-dd'));
          } else {
            params.append('saleStartDate', format(dateRange.from, 'yyyy-MM-dd'));
          }
        }
        
        if (dateRange.to) {
          if (activeDateFilter === 'due') {
            params.append('endDate', format(dateRange.to, 'yyyy-MM-dd'));
          } else {
            params.append('saleEndDate', format(dateRange.to, 'yyyy-MM-dd'));
          }
        }
      } else if (dateFilterMode === 'upTo') {
        if (activeDateFilter === 'due') {
          params.append('endDate', format(currentUpToDate, 'yyyy-MM-dd'));
        } else {
          params.append('saleEndDate', format(currentUpToDate, 'yyyy-MM-dd'));
        }
      } else if (dateFilterMode === 'on') {
        if (activeDateFilter === 'due') {
          params.append('startDate', format(currentOnDate, 'yyyy-MM-dd'));
          params.append('endDate', format(currentOnDate, 'yyyy-MM-dd'));
        } else {
          params.append('saleStartDate', format(currentOnDate, 'yyyy-MM-dd'));
          params.append('saleEndDate', format(currentOnDate, 'yyyy-MM-dd'));
        }
      }
  
      const response = await axios.get(`${process.env.NEXT_PUBLIC_API_URL}/payments/pending/${businessLineId}?${params.toString()}`);
      setPendingPayments({
        pendingCheques: response.data.pendingCheques || [],
        pendingCredits: response.data.pendingCredits || [],
        pendingOpeningBalances: response.data.pendingOpeningBalances || [],
        realizedCheques: response.data.realizedCheques || [],
        settledCredits: response.data.settledCredits || [],
      });
    } catch (err: unknown) {
      if (err instanceof AxiosError) {
        const errorMessage = err.response?.data?.message || 'Failed to fetch pending payments';
        setError(`Error: ${errorMessage}`);
        console.error('API Error:', {
          status: err.response?.status,
          statusText: err.response?.statusText,
          data: err.response?.data,
          url: err.config?.url,
          method: err.config?.method
        });
      } else {
        console.error('Unexpected error:', err);
      }      
    } finally {
      setLoading(false);
      setHasLoadedOnce(true);
    }
  // }, [selectedCustomer, dueDateRange, saleDateRange, activeDateFilter, getBusinessLineID]);
  }, [selectedCustomers, dueDateRange, saleDateRange, activeDateFilter, dateFilterMode, upToDate, saleUpToDate, dueOnDate, saleOnDate, getBusinessLineID]);
    
  // Reload customers (and their balances) on first load and after any settle/realize/delete
  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers, pendingPayments]);

  // Balances for Hide Zero Balance. Worked out here from all pending items (ignoring the date
  // filters), so it doesn't depend on the customer list endpoint returning a balance.
  useEffect(() => {
    if (!hideZeroBalance) return;
    let cancelled = false;
    (async () => {
      try {
        const businessLineId = getBusinessLineID();
        const response = await axios.get(`${process.env.NEXT_PUBLIC_API_URL}/payments/pending/${businessLineId}`);
        const balances = new Map<number, number>();
        const add = (rows: { CustomerID: number; Amount: number | string }[] = []) => {
          rows.forEach((row) => {
            const id = Number(row.CustomerID);
            balances.set(id, (balances.get(id) ?? 0) + (Number(row.Amount) || 0));
          });
        };
        add(response.data.pendingCredits);
        add(response.data.pendingCheques);
        add(response.data.pendingOpeningBalances);
        if (!cancelled) setCustomerBalances(balances);
      } catch (err) {
        console.error('Error loading customer balances:', err);
        // On failure show everyone rather than an empty list
        if (!cancelled) setCustomerBalances(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hideZeroBalance, allPendingPayments, getBusinessLineID]);

  const dropdownCustomers = useMemo(() => {
    const query = customerSearch.trim().toLowerCase();
    return customers.filter((customer) => {
      if (query && !customer.CustomerName.toLowerCase().includes(query)) return false;
      if (!hideZeroBalance || !customerBalances) return true;
      // Customers already ticked always stay in the list so they can be unticked
      if (selectedCustomers.includes(customer.CustomerID)) return true;
      return Math.abs(customerBalances.get(Number(customer.CustomerID)) ?? 0) >= 0.005;
    });
  }, [customers, customerSearch, hideZeroBalance, customerBalances, selectedCustomers]);

  const toggleCustomer = (customerId: number, checked: boolean) => {
    setSelectedCustomers((prev) =>
      checked ? (prev.includes(customerId) ? prev : [...prev, customerId]) : prev.filter((id) => id !== customerId)
    );
  };

  const selectedCustomerNames = customers
    .filter((customer) => selectedCustomers.includes(customer.CustomerID))
    .map((customer) => customer.CustomerName);

  const customerFilterLabel =
    selectedCustomers.length === 0
      ? 'All Customers'
      : selectedCustomers.length === 1
        ? selectedCustomerNames[0] ?? '1 customer'
        : `${selectedCustomers.length} customers`;

  useEffect(() => {
    fetchPendingPayments();
  }, [fetchPendingPayments]);

  // Total outstanding for the selected customer(s), added up across customers
  useEffect(() => {
    let cancelled = false;
    const fetchCustomerOutstanding = async () => {
      if (selectedCustomers.length === 0) {
        setCustomerOutstanding(null);
        return;
      }

      try {
        const results = await Promise.all(
          selectedCustomers.map((customerId) =>
            axios.get(`${process.env.NEXT_PUBLIC_API_URL}/payments/customer/${customerId}/outstanding`)
          )
        );
        const total = results.reduce((sum, response) => sum + Number(response.data.TotalOutstanding || 0), 0);
        if (!cancelled) setCustomerOutstanding(total);
      } catch (err) {
        console.error('Error fetching customer outstanding:', err);
        if (!cancelled) setCustomerOutstanding(null);
      }
    };

    fetchCustomerOutstanding();
    return () => {
      cancelled = true;
    };
  }, [selectedCustomers, allPendingPayments]);

  // Advance (paid before a bill) each customer can still use.
  const [advanceAvailable, setAdvanceAvailable] = useState<Map<number, number>>(new Map());
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const businessLineId = getBusinessLineID();
        const response = await axios.get(
          `${process.env.NEXT_PUBLIC_API_URL}/payments/customer-advances/${businessLineId}/available`
        );
        const map = new Map<number, number>();
        (response.data?.data || []).forEach((row: { CustomerID: number; Available: number }) =>
          map.set(Number(row.CustomerID), Number(row.Available) || 0)
        );
        if (!cancelled) setAdvanceAvailable(map);
      } catch (err) {
        console.error('Error loading advances:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [allPendingPayments, getBusinessLineID]);

  const selectedAdvanceAvailable = useMemo(
    () => selectedCustomers.reduce((sum, id) => sum + (advanceAvailable.get(id) ?? 0), 0),
    [selectedCustomers, advanceAvailable]
  );

  // Open confirmation dialog for Realize Cheque
  const confirmRealizeCheque = (cheque: Cheque) => {
    openRealizeDialog([cheque]);
  };

  const openRealizeDialog = (cheques: Cheque[]) => {
    if (cheques.length === 0) return;
    setRealizeDialog({
      isOpen: true,
      cheques,
      realizedDate: format(new Date(), 'yyyy-MM-dd'),
    });
  };

  const closeRealizeDialog = () => {
    if (chequeActionBusy) return;
    setRealizeDialog((prev) => ({ ...prev, isOpen: false, cheques: [] }));
  };

  const handleRealizeCheques = async () => {
    const { cheques, realizedDate } = realizeDialog;
    if (cheques.length === 0 || !realizedDate) return;
    const ids = cheques.map((cheque) => cheque.ChequePaymentID);

    try {
      setChequeActionBusy(true);
      setProcessingIds((prev) => new Set([...prev, ...ids]));
      const response = await axios.put(
        `${process.env.NEXT_PUBLIC_API_URL}/payments/cheques/realize`,
        { chequePaymentIds: ids, realizedDate }
      );
      setRealizeDialog((prev) => ({ ...prev, isOpen: false, cheques: [] }));
      setSelectedFloatingIds(new Set());
      await fetchPendingPayments();
      toast({
        title: 'Success',
        description: response.data?.message || 'Cheque realized',
        duration: 3000,
      });
    } catch (err: unknown) {
      const errorMessage =
        err instanceof AxiosError
          ? err.response?.data?.message || 'Error realizing cheque'
          : 'Error realizing cheque';
      setError(`Error: ${errorMessage}`);
      toast({ variant: 'destructive', title: 'Error', description: errorMessage, duration: 4000 });
    } finally {
      setChequeActionBusy(false);
      setProcessingIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  // Open confirmation dialog for Bounce Cheque
  const confirmBounceCheque = (cheque: Cheque) => {
    setConfirmDialog({
      isOpen: true,
      type: 'bounce',
      paymentId: cheque.ChequePaymentID,
      title: 'Bounce Cheque',
      description: `Are you sure you want to mark cheque #${cheque.ChequeNumber} as bounced? This will convert it to a credit with a due date 30 days from today.`
    });
  };

  const confirmSettleOpeningBalance = (openingBalance: OpeningBalance) => {
    setConfirmDialog({
      isOpen: true,
      type: 'settle_opening_balance',
      paymentId: openingBalance.OpeningBalanceID,
      title: 'Settle Opening Balance',
      description: `Mark the pre go-live opening balance (${openingBalance.ReferenceID}) for ${openingBalance.CustomerName} as collected? Amount: Rs. ${Number(openingBalance.Amount).toFixed(2)}. This removes it from outstanding. You can undo from Opening Balances using the Undo button.`
    });
  };

  // Settle Credit: first ask how the customer paid (Cash / Bank / Cheque), then settle
  const confirmSettleCredit = (credit: Credit) => {
    setSettleCreditDialog({
      ...emptySettleCreditDialog,
      isOpen: true,
      credit,
      paymentDate: format(new Date(), 'yyyy-MM-dd'),
      chequeDate: format(new Date(), 'yyyy-MM-dd'),
    });
  };

  const closeSettleCreditDialog = () => {
    if (settlingCredit) return;
    setSettleCreditDialog(emptySettleCreditDialog);
  };

  const settleCreditReady = (() => {
    const { credit, method, paymentDate, bankAccountId, chequeNumber, chequeDate, chequeBank } = settleCreditDialog;
    if (!credit || !method || !paymentDate) return false;
    if (method === 'BANK_TRANSFER') return Boolean(bankAccountId);
    if (method === 'CHEQUE') return Boolean(chequeNumber.trim() && chequeDate && chequeBank.trim());
    return true;
  })();

  const handleSettleCreditWithMethod = async () => {
    const { credit, method, paymentDate, bankAccountId, cashBookId, chequeNumber, chequeDate, chequeBank } = settleCreditDialog;
    if (!credit || !method || !settleCreditReady) return;

    const amount = parseFloat(Number(credit.Amount).toFixed(2));
    const payload = {
      amount,
      paymentMethod: method,
      settledDate: paymentDate,
      selectedItems: [
        { type: 'credit', creditPaymentId: credit.CreditPaymentID, amount },
      ],
      ...(method === 'BANK_TRANSFER' && { bankAccountId: Number(bankAccountId) }),
      ...(method === 'CASH' && cashBookId && { cashBookId: Number(cashBookId) }),
      ...(method === 'CHEQUE' && {
        cheques: [
          {
            chequeNumber: chequeNumber.trim(),
            bank: chequeBank.trim(),
            realizeDate: chequeDate,
            receivedDate: paymentDate,
            chequeStage: 'in_hand',
            amount,
          },
        ],
      }),
    };

    try {
      setSettlingCredit(true);
      setProcessingIds(prev => new Set(prev).add(credit.CreditPaymentID));
      await axios.post(
        `${process.env.NEXT_PUBLIC_API_URL}/payments/customer/${credit.CustomerID}/settle-amount`,
        payload
      );
      setSettleCreditDialog(emptySettleCreditDialog);
      await fetchPendingPayments();
      toast({
        title: 'Success',
        description:
          method === 'CHEQUE'
            ? 'Credit settled with a cheque. The cheque is now under pending cheques.'
            : 'Credit has been settled successfully',
        duration: 3000,
      });
    } catch (err: unknown) {
      const errorMessage =
        err instanceof AxiosError
          ? err.response?.data?.message || 'Error settling credit'
          : 'Error settling credit';
      setError(`Error: ${errorMessage}`);
      toast({
        variant: 'destructive',
        title: 'Error',
        description: errorMessage,
        duration: 3000,
      });
    } finally {
      setSettlingCredit(false);
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(credit.CreditPaymentID);
        return newSet;
      });
    }
  };

  // Open confirmation dialog for Delete Cheque Realization
  const confirmDeleteChequeRealization = (cheque: Cheque) => {
    // An advance cheque has no sale; it is deleted with its advance.
    if (cheque.AdvanceID) {
      toast({
        title: 'Advance cheque',
        description: 'This cheque is an advance payment. Delete it from the Advances tab.',
      });
      setActiveTab('advances');
      return;
    }
    setConfirmDialog({
      isOpen: true,
      type: 'delete_cheque',
      paymentId: cheque.ChequePaymentID,
      title: 'Delete Cheque Payment',
      description: `Are you sure you want to delete this cheque payment? This action will also delete the associated sale and restore product quantities to inventory.`,
      paymentDetails: {
        customerName: cheque.CustomerName,
        amount: cheque.Amount,
        chequeNumber: cheque.ChequeNumber,
        bank: cheque.Bank
      }
    });
  };

  const confirmDeleteOpeningBalance = (openingBalance: OpeningBalance) => {
    setConfirmDialog({
      isOpen: true,
      type: 'delete_opening_balance',
      paymentId: openingBalance.OpeningBalanceID,
      title: 'Delete Opening Balance',
      description: `Delete the opening balance (${openingBalance.ReferenceID}) of ${formatCurrency(openingBalance.Amount)} for ${openingBalance.CustomerName}? This removes it from outstanding totals.`,
      paymentDetails: {
        customerName: openingBalance.CustomerName,
        amount: openingBalance.Amount,
      },
    });
  };

  // Open confirmation dialog for Delete Credit Settlement
  const confirmDeleteCreditSettlement = (credit: Credit) => {
    setConfirmDialog({
      isOpen: true,
      type: 'delete_credit',
      paymentId: credit.CreditPaymentID,
      title: 'Delete Credit Payment',
      description: `Are you sure you want to delete this credit payment? This action will also delete the associated sale and restore product quantities to inventory.`,
      paymentDetails: {
        customerName: credit.CustomerName,
        amount: credit.Amount,
        dueDate: credit.DueDate
      }
    });
  };

  // Close confirmation dialog
  const closeConfirmDialog = () => {
    setConfirmDialog(prev => ({ ...prev, isOpen: false }));
  };

  // Confirm action handler
  const handleConfirmAction = async () => {
    const { type, paymentId } = confirmDialog;
    closeConfirmDialog();
    
    if (!paymentId) return;
    
    switch (type) {
      case 'realize':
        await handleRealizeCheque(paymentId);
        break;
      case 'bounce':
        await handleBounceCheque(paymentId);
        break;
      case 'settle':
        await handleSettleCredit(paymentId);
        break;
      case 'settle_opening_balance':
        await handleSettleOpeningBalance(paymentId);
        break;
      case 'delete_cheque':
        await handleDeleteChequeRealization(paymentId);
        break;
      case 'delete_credit':
        await handleDeleteCreditSettlement(paymentId);
        break;
      case 'delete_opening_balance':
        await handleDeleteOpeningBalance(paymentId);
        break;
    }
  };

  const handleRealizeCheque = async (chequePaymentId: string | number) => {
    try {
      setProcessingIds(prev => new Set(prev).add(chequePaymentId));
      await axios.put(`${process.env.NEXT_PUBLIC_API_URL}/payments/cheque/${chequePaymentId}/realize`);
      await fetchPendingPayments();
      toast({
        title: "Success",
        description: "Cheque has been realized successfully",
        duration: 3000,
      })
    } catch (err: unknown) {
      if (err instanceof AxiosError) {
        const errorMessage = err.response?.data?.message || 'Error realizing cheque';
        setError(`Error: ${errorMessage}`);
        console.error('API Error:', {
          status: err.response?.status,
          statusText: err.response?.statusText,
          data: err.response?.data,
          url: err.config?.url,
          method: err.config?.method
        });
        toast({
          variant: "destructive",
          title: "Error",
          description: err instanceof AxiosError 
            ? err.response?.data?.message || 'Error realizing cheque'
            : 'Error realizing cheque',
          duration: 3000,
        })
      } else {
        console.error('Unexpected error:', err);
      }
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(chequePaymentId);
        return newSet;
      });
    }
  };

  const handleBounceCheque = async (chequePaymentId: string | number) => {
    try {
      setProcessingIds(prev => new Set(prev).add(chequePaymentId));
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + 30);
      
      await axios.put(`${process.env.NEXT_PUBLIC_API_URL}/payments/cheque/${chequePaymentId}/bounce`, {
        dueDate: dueDate.toISOString().split('T')[0]
      });
      await fetchPendingPayments();
      toast({
        title: "Success",
        description: "Cheque has been marked as bounced and converted to credit",
        duration: 3000,
      })
    } catch (err: unknown) {
      if (err instanceof AxiosError) {
        const errorMessage = err.response?.data?.message || 'Error making cheque as bounced';
        setError(`Error: ${errorMessage}`);
        console.error('API Error:', {
          status: err.response?.status,
          statusText: err.response?.statusText,
          data: err.response?.data,
          url: err.config?.url,
          method: err.config?.method
        });
        toast({
          variant: "destructive",
          title: "Error",
          description: err instanceof AxiosError 
            ? err.response?.data?.message || 'Error marking cheque as bounced'
            : 'Error marking cheque as bounced',
          duration: 3000,
        })
      } else {
        console.error('Unexpected error:', err);
      }
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(chequePaymentId);
        return newSet;
      });
    }
  };

  const openMarkDepositedDialog = (chequeOrCheques: Cheque | Cheque[]) => {
    const cheques = Array.isArray(chequeOrCheques) ? chequeOrCheques : [chequeOrCheques];
    if (cheques.length === 0) return;
    setMarkDepositedDialog((prev) => ({
      isOpen: true,
      cheques,
      depositedDate: format(new Date(), 'yyyy-MM-dd'),
      // Remember the last account used; most cheques go to the same one
      bankAccountId: prev.bankAccountId,
    }));
  };

  const closeMarkDepositedDialog = () => {
    if (chequeActionBusy) return;
    setMarkDepositedDialog((prev) => ({ ...prev, isOpen: false, cheques: [] }));
  };

  const handleMarkChequeDeposited = async () => {
    const { cheques, depositedDate, bankAccountId } = markDepositedDialog;
    if (cheques.length === 0 || !bankAccountId) return;
    const ids = cheques.map((cheque) => cheque.ChequePaymentID);

    try {
      setChequeActionBusy(true);
      setProcessingIds((prev) => new Set([...prev, ...ids]));
      const response = await axios.put(
        `${process.env.NEXT_PUBLIC_API_URL}/payments/cheques/deposit`,
        { chequePaymentIds: ids, depositedDate, bankAccountId: Number(bankAccountId) }
      );
      setMarkDepositedDialog((prev) => ({ ...prev, isOpen: false, cheques: [] }));
      setSelectedInHandIds(new Set());
      await fetchPendingPayments();
      toast({
        title: 'Success',
        description: `${response.data?.message || 'Cheque deposited'}. Moved to floating.`,
        duration: 3000,
      });
    } catch (err: unknown) {
      const errorMessage =
        err instanceof AxiosError
          ? err.response?.data?.message || 'Error marking cheque as deposited'
          : 'Error marking cheque as deposited';
      setError(`Error: ${errorMessage}`);
      toast({
        variant: 'destructive',
        title: 'Error',
        description: errorMessage,
        duration: 4000,
      });
    } finally {
      setChequeActionBusy(false);
      setProcessingIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  const handleSettleOpeningBalance = async (openingBalanceId: string | number) => {
    try {
      setProcessingIds(prev => new Set(prev).add(openingBalanceId));
      await axios.put(`${process.env.NEXT_PUBLIC_API_URL}/payments/opening-balance/${openingBalanceId}/settle`);
      await fetchPendingPayments();
      toast({
        title: "Success",
        description: "Opening balance settled. Undo from Opening Balances if this was a mistake.",
        duration: 5000,
      });
    } catch (err: unknown) {
      if (err instanceof AxiosError) {
        const errorMessage = err.response?.data?.message || 'Error settling opening balance';
        setError(`Error: ${errorMessage}`);
        toast({
          variant: "destructive",
          title: "Error",
          description: errorMessage,
          duration: 3000,
        });
      } else {
        console.error('Unexpected error:', err);
      }
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(openingBalanceId);
        return newSet;
      });
    }
  };

  const handleDeleteOpeningBalance = async (openingBalanceId: string | number) => {
    try {
      setProcessingIds(prev => new Set(prev).add(openingBalanceId));
      await axios.delete(`${process.env.NEXT_PUBLIC_API_URL}/opening-balances/${openingBalanceId}`);
      await fetchPendingPayments();
      toast({
        title: "Success",
        description: "Opening balance removed",
        duration: 3000,
      });
    } catch (err: unknown) {
      if (err instanceof AxiosError) {
        const errorMessage = err.response?.data?.message || 'Error deleting opening balance';
        setError(`Error: ${errorMessage}`);
        toast({
          variant: "destructive",
          title: "Error",
          description: errorMessage,
          duration: 3000,
        });
      } else {
        console.error('Unexpected error:', err);
      }
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(openingBalanceId);
        return newSet;
      });
    }
  };

  const handleSettleCredit = async (creditPaymentId: string | number) => {
    try {
      setProcessingIds(prev => new Set(prev).add(creditPaymentId));
      await axios.put(`${process.env.NEXT_PUBLIC_API_URL}/payments/credit/${creditPaymentId}/settle`);
      await fetchPendingPayments();
      toast({
        title: "Success",
        description: "Credit has been settled successfully",
        duration: 3000,
      })
    } catch (err: unknown) {
      if (err instanceof AxiosError) {
        const errorMessage = err.response?.data?.message || 'Error settling credit';
        setError(`Error: ${errorMessage}`);
        console.error('API Error:', {
          status: err.response?.status,
          statusText: err.response?.statusText,
          data: err.response?.data,
          url: err.config?.url,
          method: err.config?.method
        });
        toast({
          variant: "destructive",
          title: "Error",
          description: err instanceof AxiosError 
            ? err.response?.data?.message || 'Error settling credit'
            : 'Error settling credit',
          duration: 3000,
        })
      } else {
        console.error('Unexpected error:', err);
      }
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(creditPaymentId);
        return newSet;
      });
    }
  };

  const handleDeleteChequeRealization = async (chequePaymentId: string | number) => {
    try {
      setProcessingIds(prev => new Set(prev).add(chequePaymentId));
      await axios.delete(`${process.env.NEXT_PUBLIC_API_URL}/payments/cheque/${chequePaymentId}`);
      await fetchPendingPayments();
      toast({
        title: "Success",
        description: "Cheque payment and associated sale have been deleted successfully.",
        duration: 3000,
      })
    } catch (err: unknown) {
      if (err instanceof AxiosError) {
        const errorMessage = err.response?.data?.message || 'Error deleting cheque payment';
        setError(`Error: ${errorMessage}`);
        console.error('API Error:', {
          status: err.response?.status,
          statusText: err.response?.statusText,
          data: err.response?.data,
          url: err.config?.url,
          method: err.config?.method
        });
        toast({
          variant: "destructive",
          title: "Error",
          description: err instanceof AxiosError 
            ? err.response?.data?.message || 'Error deleting cheque payment'
            : 'Error deleting cheque payment',
          duration: 3000,
        })
      } else {
        console.error('Unexpected error:', err);
      }
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(chequePaymentId);
        return newSet;
      });
    }
  };

  const handleDeleteCreditSettlement = async (creditPaymentId: string | number) => {
    try {
      setProcessingIds(prev => new Set(prev).add(creditPaymentId));
      await axios.delete(`${process.env.NEXT_PUBLIC_API_URL}/payments/credit/${creditPaymentId}`);
      await fetchPendingPayments();
      toast({
        title: "Success",
        description: "Credit payment and associated sale have been deleted successfully.",
        duration: 3000,
      })
    } catch (err: unknown) {
      if (err instanceof AxiosError) {
        const errorMessage = err.response?.data?.message || 'Error deleting credit payment';
        setError(`Error: ${errorMessage}`);
        console.error('API Error:', {
          status: err.response?.status,
          statusText: err.response?.statusText,
          data: err.response?.data,
          url: err.config?.url,
          method: err.config?.method
        });
        toast({
          variant: "destructive",
          title: "Error",
          description: err instanceof AxiosError 
            ? err.response?.data?.message || 'Error deleting credit payment'
            : 'Error deleting credit payment',
          duration: 3000,
        })
      } else {
        console.error('Unexpected error:', err);
      }
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(creditPaymentId);
        return newSet;
      });
    }
  };

  // Only block the page on the very first load. Reloads after an action keep
  // the page (and the open tab) on screen.
  if (loading && !hasLoadedOnce) {
    return (
      <Card>
        <CardContent className="p-6">
          <div className="flex justify-center items-center">
            Loading payments...
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="bg-gray-50 border-b border-gray-200 flex flex-row items-start justify-between">
          <CardTitle className="text-xl font-semibold text-gray-800">
            Payment Management
          </CardTitle>
           <Button 
            variant="outline" 
            onClick={() => setCustomSettlementOpen(true)}
            className="mr-4"
          >
            Custom Credit Settlement
          </Button>
          <Button
            variant="outline"
            onClick={() => setCreditReportOpen(true)}
            className="mr-4 flex items-center gap-2"
          >
            <FileDown className="h-4 w-4" />
            Credit Balance Report
          </Button>

          <div className="flex gap-4">
            <div className="flex flex-col gap-2">
              <Popover open={customerFilterOpen} onOpenChange={setCustomerFilterOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-[220px] justify-between font-normal">
                    <span className="truncate">{customerFilterLabel}</span>
                    <ChevronDown className="h-4 w-4 opacity-50 shrink-0" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[280px] p-2">
                  <Input
                    placeholder="Search customers..."
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    className="mb-2 h-8"
                  />
                  <div className="mb-1 flex items-center justify-between px-1 text-xs text-muted-foreground">
                    <span>{selectedCustomers.length === 0 ? 'Showing all customers' : `${selectedCustomers.length} selected`}</span>
                    <div className="flex gap-3">
                      <button
                        type="button"
                        className="underline"
                        onClick={() =>
                          setSelectedCustomers((prev) => {
                            const next = new Set(prev);
                            dropdownCustomers.forEach((customer) => next.add(customer.CustomerID));
                            return Array.from(next);
                          })
                        }
                      >
                        Select shown
                      </button>
                      <button type="button" className="underline" onClick={() => setSelectedCustomers([])}>
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="max-h-64 overflow-y-auto">
                    {dropdownCustomers.length === 0 ? (
                      <div className="py-4 text-center text-sm text-muted-foreground">No customers found</div>
                    ) : (
                      dropdownCustomers.map((customer) => (
                        <label
                          key={customer.CustomerID}
                          className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 text-sm hover:bg-muted"
                        >
                          <Checkbox
                            checked={selectedCustomers.includes(customer.CustomerID)}
                            onCheckedChange={(checked) => toggleCustomer(customer.CustomerID, checked === true)}
                          />
                          <span className="truncate">{customer.CustomerName}</span>
                        </label>
                      ))
                    )}
                  </div>
                </PopoverContent>
              </Popover>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <button
                  type="button"
                  role="switch"
                  aria-checked={hideZeroBalance}
                  onClick={() => setHideZeroBalance((prev) => !prev)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    hideZeroBalance ? 'bg-primary' : 'bg-gray-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      hideZeroBalance ? 'translate-x-[18px]' : 'translate-x-0.5'
                    }`}
                  />
                </button>
                Hide Zero Balance Customers
              </label>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex gap-2 items-center">
                <Button 
                  variant={activeDateFilter === 'sale' ? "default" : "outline"}
                  onClick={() => setActiveDateFilter('sale')}
                  className="text-xs px-2 py-1 h-auto"
                >
                  Sale Date Filter
                </Button>
                <Button 
                  variant={activeDateFilter === 'due' ? "default" : "outline"}
                  onClick={() => setActiveDateFilter('due')}
                  className="text-xs px-2 py-1 h-auto"
                >
                  Due Date Filter
                </Button>              
              </div>

              <div className="flex gap-2 items-center mt-2">
                <Button 
                  variant={dateFilterMode === 'range' ? "default" : "outline"}
                  onClick={() => setDateFilterMode('range')}
                  className="text-xs px-2 py-1 h-auto"
                >
                  Date Range
                </Button>
                <Button 
                  variant={dateFilterMode === 'upTo' ? "default" : "outline"}
                  onClick={() => setDateFilterMode('upTo')}
                  className="text-xs px-2 py-1 h-auto"
                >
                  Up To Date
                </Button>  
                <Button 
                  variant={dateFilterMode === 'on' ? "default" : "outline"}
                  onClick={() => setDateFilterMode('on')}
                  className="text-xs px-2 py-1 h-auto"
                >
                  On Date
                </Button>            
              </div>
              
              {/* {activeDateFilter === 'due' ? (
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-gray-500">Payment Due/Realize Date Range</span>
                  <DatePickerWithRange
                    selected={dueDateRange}
                    onChange={(range) => {
                      if (range?.from && range?.to) {
                        setDueDateRange({ from: range.from, to: range.to });
                      }
                    }}
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-gray-500">Sale Date Range</span>
                  <DatePickerWithRange
                    selected={saleDateRange}
                    onChange={(range) => {
                      if (range?.from && range?.to) {
                        setSaleDateRange({ from: range.from, to: range.to });
                      }
                    }}
                  />
                </div>
              )} */}

              {activeDateFilter === 'due' ? (
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-gray-500">
                    {dateFilterMode === 'range' ? 'Payment Due/Realize Date Range' : dateFilterMode === 'upTo' ? 'Due/Realize Up To Date' : 'Due/Realize On Date'}
                  </span>
                  {dateFilterMode === 'range' ? (
                    <DatePickerWithRange
                      selected={dueDateRange}
                      onChange={(range) => {
                        if (range?.from && range?.to) {
                          setDueDateRange({ from: range.from, to: range.to });
                        }
                      }}
                    />
                  ) : dateFilterMode === 'upTo' ? (
                    <DatePicker
                      selectedDate={upToDate}
                      onDateChange={setUpToDate}
                    />
                  ) : (
                    <DatePicker
                      selectedDate={dueOnDate}
                      onDateChange={setDueOnDate}
                    />
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-gray-500">
                    {dateFilterMode === 'range' ? 'Sale Date Range' : dateFilterMode === 'upTo' ? 'Sale Up To Date' : 'Sale On Date'}
                  </span>
                  {dateFilterMode === 'range' ? (
                    <DatePickerWithRange
                      selected={saleDateRange}
                      onChange={(range) => {
                        if (range?.from && range?.to) {
                          setSaleDateRange({ from: range.from, to: range.to });
                        }
                      }}
                    />
                  ) : dateFilterMode === 'upTo' ? (
                    <DatePicker
                      selectedDate={saleUpToDate}
                      onDateChange={setSaleUpToDate}
                    />
                  ) : (
                    <DatePicker
                      selectedDate={saleOnDate}
                      onDateChange={setSaleOnDate}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
          
        </CardHeader>

        <div className="mx-4 mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card className="border-blue-100 bg-blue-50">
            <CardContent className="pt-6">
              <p className="text-sm text-blue-700">Credit Balance</p>
              <p className="text-2xl font-bold tabular-nums text-blue-900">
                {formatCurrency(creditBalance)}
              </p>
              <p className="mt-1 text-xs text-blue-600">
                After in-hand &amp; floating cheques and cash
              </p>
            </CardContent>
          </Card>
          <Card className="border-slate-200 bg-slate-50">
            <CardContent className="pt-6">
              <p className="text-sm text-slate-700">Total Cheque</p>
              <p className="text-2xl font-bold tabular-nums text-slate-900">
                {formatCurrency(totalChequeAmount)}
              </p>
            </CardContent>
          </Card>
          <Card className="border-amber-200 bg-amber-50">
            <CardContent className="pt-6">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm text-amber-700">Cheque in Hand</p>
                {inHandCheques.length > 0 && (
                  <span className="rounded-full bg-amber-600 px-2 py-0.5 text-xs font-semibold text-white">
                    {inHandCheques.length}
                  </span>
                )}
              </div>
              <p className="mt-1 text-2xl font-bold tabular-nums text-amber-900">
                {formatCurrency(chequeOnHandTotal)}
              </p>
              <p className="mt-1 text-xs text-amber-700">
                Received but not yet deposited
              </p>
            </CardContent>
          </Card>
          <Card className="border-emerald-200 bg-emerald-50">
            <CardContent className="pt-6">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm text-emerald-700">Floating Cheques</p>
                {floatingCheques.length > 0 && (
                  <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">
                    {floatingCheques.length}
                  </span>
                )}
              </div>
              <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-900">
                {formatCurrency(floatingChequeTotal)}
              </p>
              <p className="mt-1 text-xs text-emerald-700">
                Deposited and pending realization
              </p>
            </CardContent>
          </Card>
        </div>

        {selectedCustomers.length > 0 && customerOutstanding !== null && (
          <div className="mx-4 mt-4">
            <Card>
              <CardContent className="pt-6">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Customer Total Outstanding</p>
                    <p className="text-2xl font-bold">{formatCurrency(customerOutstanding)}</p>
                    {selectedAdvanceAvailable > 0.009 && (
                      <button
                        type="button"
                        className="mt-1 text-sm text-green-700 underline-offset-2 hover:underline"
                        onClick={() => setActiveTab('advances')}
                      >
                        Advance available: {formatCurrency(selectedAdvanceAvailable)}
                      </button>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {selectedCustomerNames.join(', ')}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        )}
        
        {error && (
          <Alert variant="destructive" className="m-4">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as 'credit' | 'cheques' | 'payments' | 'advances')}
          className="mt-4 ml-4"
        >
          <TabsList>
            <TabsTrigger value="credit">
              Pending Credits ({pendingCreditRows.length})
            </TabsTrigger>
            <TabsTrigger value="cheques">
              Pending Cheques ({pendingPayments.pendingCheques.length})
            </TabsTrigger>
            <TabsTrigger value="payments">Payments Received</TabsTrigger>
            <TabsTrigger value="advances">Advances</TabsTrigger>
          </TabsList>

          <TabsContent value="cheques">
            <CardContent className="mt-6 space-y-8">
              <div>
                <h3 className="text-lg font-semibold mb-3">
                  In hand ({inHandCheques.length})
                </h3>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <p className="text-sm text-muted-foreground">
                    Physical cheque received, but not yet deposited at the bank. Tick several to deposit them together.
                  </p>
                  <Button
                    size="sm"
                    onClick={() => openMarkDepositedDialog(selectedInHandCheques)}
                    disabled={selectedInHandCheques.length === 0 || chequeActionBusy}
                  >
                    Deposit selected ({selectedInHandCheques.length})
                    {selectedInHandCheques.length > 0 && ` · ${formatCurrency(sumChequeAmounts(selectedInHandCheques))}`}
                  </Button>
                </div>
                <Table className="border">
                  <TableHeader className="bg-gray-50">
                    <TableRow>
                      <TableHead className="w-10">
                        <Checkbox
                          aria-label="Select all cheques in hand"
                          checked={
                            inHandCheques.length > 0 &&
                            selectedInHandCheques.length === inHandCheques.length
                          }
                          onCheckedChange={(checked) =>
                            setSelectedInHandIds(
                              checked ? new Set(inHandCheques.map((c) => c.ChequePaymentID)) : new Set()
                            )
                          }
                          disabled={inHandCheques.length === 0}
                        />
                      </TableHead>
                      <TableHead className="text-black w-40 font-bold">Cheque #</TableHead>
                      <TableHead className="text-black font-bold">Customer</TableHead>
                      <TableHead className="text-black font-bold">Received</TableHead>
                      <TableHead className="text-black font-bold">Realize Date</TableHead>
                      <TableHead className="text-black font-bold">Bank</TableHead>
                      <TableHead className="text-black font-bold text-right">Amount</TableHead>
                      <TableHead className="text-black font-bold text-right">Credit Limit</TableHead>
                      <TableHead className="text-black font-bold text-center">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                  {inHandCheques.map((cheque) => (
                    <TableRow
                      key={cheque.ChequePaymentID}
                      data-state={selectedInHandIds.has(cheque.ChequePaymentID) ? 'selected' : undefined}
                    >
                      <TableCell>
                        <Checkbox
                          aria-label={`Select cheque ${cheque.ChequeNumber}`}
                          checked={selectedInHandIds.has(cheque.ChequePaymentID)}
                          onCheckedChange={(checked) =>
                            toggleChequeSelection(setSelectedInHandIds, cheque.ChequePaymentID, checked === true)
                          }
                        />
                      </TableCell>
                      <TableCell>{cheque.ChequeNumber}</TableCell>
                      <TableCell>
                        {cheque.CustomerName}
                        {cheque.AdvanceID && (
                          <span className="ml-1 rounded border px-1 text-[10px] text-muted-foreground">Advance</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {cheque.ReceivedDate
                          ? format(new Date(cheque.ReceivedDate), 'yyyy-MM-dd')
                          : '—'}
                      </TableCell>
                      <TableCell>
                        {format(new Date(cheque.RealizeDate), 'yyyy-MM-dd')}
                      </TableCell>
                      <TableCell>{cheque.Bank}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(cheque.Amount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(cheque.CreditLimit)}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-center items-center gap-2">
                          <Button
                            variant="default"
                            onClick={() => openMarkDepositedDialog(cheque)}
                            disabled={processingIds.has(cheque.ChequePaymentID)}
                            size="sm"
                          >
                            {processingIds.has(cheque.ChequePaymentID) ? 'Processing...' : 'Mark deposited'}
                          </Button>
                          {user?.userType !== 'management' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => confirmDeleteChequeRealization(cheque)}
                            disabled={processingIds.has(cheque.ChequePaymentID)}
                            className="hover:bg-red-50 hover:text-red-600"
                            title="Delete Payment & Sale"
                          >
                            {processingIds.has(cheque.ChequePaymentID) ? (
                              <div className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600" />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {inHandCheques.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center py-4">
                        No cheques in hand
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-3">
                  Floating ({floatingCheques.length})
                </h3>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <p className="text-sm text-muted-foreground">
                    Cheque has been deposited and is pending bank realization. Tick several to realize them together.
                  </p>
                  <Button
                    size="sm"
                    onClick={() => openRealizeDialog(selectedFloatingCheques)}
                    disabled={selectedFloatingCheques.length === 0 || chequeActionBusy}
                  >
                    Realize selected ({selectedFloatingCheques.length})
                    {selectedFloatingCheques.length > 0 && ` · ${formatCurrency(sumChequeAmounts(selectedFloatingCheques))}`}
                  </Button>
                </div>
                <Table className="border">
                  <TableHeader className="bg-gray-50">
                    <TableRow>
                      <TableHead className="w-10">
                        <Checkbox
                          aria-label="Select all floating cheques"
                          checked={
                            floatingCheques.length > 0 &&
                            selectedFloatingCheques.length === floatingCheques.length
                          }
                          onCheckedChange={(checked) =>
                            setSelectedFloatingIds(
                              checked ? new Set(floatingCheques.map((c) => c.ChequePaymentID)) : new Set()
                            )
                          }
                          disabled={floatingCheques.length === 0}
                        />
                      </TableHead>
                      <TableHead className="text-black w-40 font-bold">Cheque #</TableHead>
                      <TableHead className="text-black font-bold">Customer</TableHead>
                      <TableHead className="text-black font-bold">Deposited</TableHead>
                      <TableHead className="text-black font-bold">Deposited To</TableHead>
                      <TableHead className="text-black font-bold">Realize Date</TableHead>
                      <TableHead className="text-black font-bold">Bank</TableHead>
                      <TableHead className="text-black font-bold text-right">Amount</TableHead>
                      <TableHead className="text-black font-bold text-right">Credit Limit</TableHead>
                      <TableHead className="text-black font-bold text-center">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                  {floatingCheques.map((cheque) => (
                    <TableRow
                      key={cheque.ChequePaymentID}
                      data-state={selectedFloatingIds.has(cheque.ChequePaymentID) ? 'selected' : undefined}
                    >
                      <TableCell>
                        <Checkbox
                          aria-label={`Select cheque ${cheque.ChequeNumber}`}
                          checked={selectedFloatingIds.has(cheque.ChequePaymentID)}
                          onCheckedChange={(checked) =>
                            toggleChequeSelection(setSelectedFloatingIds, cheque.ChequePaymentID, checked === true)
                          }
                        />
                      </TableCell>
                      <TableCell>{cheque.ChequeNumber}</TableCell>
                      <TableCell>
                        {cheque.CustomerName}
                        {cheque.AdvanceID && (
                          <span className="ml-1 rounded border px-1 text-[10px] text-muted-foreground">Advance</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {cheque.DepositedDate
                          ? format(new Date(cheque.DepositedDate), 'yyyy-MM-dd')
                          : '—'}
                      </TableCell>
                      <TableCell>{cheque.DepositBankAccountName || '—'}</TableCell>
                      <TableCell>
                        {format(new Date(cheque.RealizeDate), 'yyyy-MM-dd')}
                      </TableCell>
                      <TableCell>{cheque.Bank}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(cheque.Amount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(cheque.CreditLimit)}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-center items-center gap-2">
                          <Button 
                            variant="default"
                            onClick={() => confirmRealizeCheque(cheque)}
                            disabled={processingIds.has(cheque.ChequePaymentID)}
                            size="sm"
                          >
                            {processingIds.has(cheque.ChequePaymentID) ? 'Processing...' : 'Realize'}
                          </Button>
                          <Button 
                            variant="outline"
                            onClick={() => confirmBounceCheque(cheque)}
                            disabled={processingIds.has(cheque.ChequePaymentID)}
                            size="sm"
                          >
                            {processingIds.has(cheque.ChequePaymentID) ? 'Processing...' : 'Bounce'}
                          </Button>
                          {user?.userType !== 'management' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => confirmDeleteChequeRealization(cheque)}
                            disabled={processingIds.has(cheque.ChequePaymentID)}
                            className="hover:bg-red-50 hover:text-red-600"
                            title="Delete Payment & Sale"
                          >
                            {processingIds.has(cheque.ChequePaymentID) ? (
                              <div className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600" />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {floatingCheques.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-4">
                        No floating cheques
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              </div>
            </CardContent>
          </TabsContent>

          <TabsContent value="credit">
            <CardContent className="mt-6">
              <Table className="border">
                <TableHeader className="bg-gray-50">
                  <TableRow>
                    <TableHead className="text-black font-bold">Customer</TableHead>
                    <TableHead className="text-black font-bold">Bill Date</TableHead>
                    <TableHead className="text-black font-bold">Due Date</TableHead>
                    <TableHead className="text-black font-bold text-right">Amount</TableHead>
                    <TableHead className="text-black font-bold text-right">Credit Limit</TableHead>
                    <TableHead className="text-black font-bold text-center">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pendingCreditRows.map((row) => {
                    if (row.kind === 'credit') {
                      const { credit, displayAmount } = row;

                      return (
                        <TableRow key={`credit-${credit.CreditPaymentID}`}>
                          <TableCell>{credit.CustomerName}</TableCell>
                          <TableCell>
                            {credit.SaleDate
                              ? format(new Date(credit.SaleDate), 'yyyy-MM-dd')
                              : '—'}
                          </TableCell>
                          <TableCell>
                            {format(new Date(credit.DueDate), 'yyyy-MM-dd')}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(displayAmount)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(credit.CreditLimit)}
                          </TableCell>
                          <TableCell>
                            <div className="flex justify-center items-center gap-2">
                              <Button
                                variant="default"
                                onClick={() => confirmSettleCredit(credit)}
                                disabled={processingIds.has(credit.CreditPaymentID)}
                                size="sm"
                              >
                                {processingIds.has(credit.CreditPaymentID) ? 'Processing...' : 'Settle'}
                              </Button>
                              {user?.userType !== 'management' && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => confirmDeleteCreditSettlement(credit)}
                                  disabled={processingIds.has(credit.CreditPaymentID)}
                                  className="hover:bg-red-50 hover:text-red-600"
                                  title="Delete Payment & Sale"
                                >
                                  {processingIds.has(credit.CreditPaymentID) ? (
                                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600" />
                                  ) : (
                                    <Trash2 className="h-4 w-4" />
                                  )}
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    }

                    const { openingBalance, displayAmount } = row;

                    return (
                      <TableRow key={`ob-${openingBalance.OpeningBalanceID}`}>
                        <TableCell>{openingBalance.CustomerName}</TableCell>
                        <TableCell>
                          {format(new Date(openingBalance.BalanceDate), 'yyyy-MM-dd')}
                        </TableCell>
                        <TableCell>
                          {format(new Date(openingBalance.BalanceDate), 'yyyy-MM-dd')}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCurrency(displayAmount)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCurrency(openingBalance.CreditLimit)}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-center items-center gap-2">
                            <Button
                              variant="default"
                              onClick={() => confirmSettleOpeningBalance(openingBalance)}
                              disabled={processingIds.has(openingBalance.OpeningBalanceID)}
                              size="sm"
                            >
                              {processingIds.has(openingBalance.OpeningBalanceID) ? 'Processing...' : 'Settle'}
                            </Button>
                            {user?.userType !== 'management' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => confirmDeleteOpeningBalance(openingBalance)}
                                disabled={processingIds.has(openingBalance.OpeningBalanceID)}
                                className="hover:bg-red-50 hover:text-red-600"
                                title="Delete Opening Balance"
                              >
                                {processingIds.has(openingBalance.OpeningBalanceID) ? (
                                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {pendingCreditRows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-4">
                        No pending credits found
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </TabsContent>
          <TabsContent value="payments">
            <CustomerPaymentsTab
              businessLineId={getBusinessLineID()}
              customerIds={selectedCustomers}
              onChanged={fetchPendingPayments}
            />
          </TabsContent>
          <TabsContent value="advances">
            <CustomerAdvancesTab
              businessLineId={getBusinessLineID()}
              customers={customers}
              customerIds={selectedCustomers}
              onChanged={fetchPendingPayments}
            />
          </TabsContent>
        </Tabs>
      </Card>

      {/* Settle Credit Dialog */}
      <Dialog open={settleCreditDialog.isOpen} onOpenChange={(open) => !open && closeSettleCreditDialog()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Settle Credit</DialogTitle>
            <DialogDescription>
              {settleCreditDialog.credit
                ? `${settleCreditDialog.credit.CustomerName} — ${formatCurrency(settleCreditDialog.credit.Amount)}. How did the customer pay?`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label>Payment method</Label>
              <Select
                value={settleCreditDialog.method || undefined}
                onValueChange={(value) =>
                  setSettleCreditDialog((prev) => ({ ...prev, method: value as SettleMethod }))
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select payment method" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CASH">Cash</SelectItem>
                  <SelectItem value="BANK_TRANSFER">Bank Account</SelectItem>
                  <SelectItem value="CHEQUE">Cheque</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="settle-payment-date">Payment received on</Label>
              <Input
                id="settle-payment-date"
                type="date"
                value={settleCreditDialog.paymentDate}
                max={format(new Date(), 'yyyy-MM-dd')}
                onChange={(e) =>
                  setSettleCreditDialog((prev) => ({ ...prev, paymentDate: e.target.value }))
                }
              />
            </div>

            {settleCreditDialog.method === 'CASH' && (
              <CashBookSelect
                value={settleCreditDialog.cashBookId}
                onChange={(value) =>
                  setSettleCreditDialog((prev) => ({ ...prev, cashBookId: value }))
                }
              />
            )}

            {settleCreditDialog.method === 'BANK_TRANSFER' && (
              <div>
                <Label>Received in account</Label>
                <BankAccountSelect
                  value={settleCreditDialog.bankAccountId}
                  onChange={(value) =>
                    setSettleCreditDialog((prev) => ({ ...prev, bankAccountId: value }))
                  }
                  placeholder="Select bank account"
                />
              </div>
            )}

            {settleCreditDialog.method === 'CHEQUE' && (
              <div className="space-y-4">
                <div>
                  <Label htmlFor="settle-cheque-number">Cheque No</Label>
                  <Input
                    id="settle-cheque-number"
                    value={settleCreditDialog.chequeNumber}
                    onChange={(e) =>
                      setSettleCreditDialog((prev) => ({ ...prev, chequeNumber: e.target.value }))
                    }
                    placeholder="Enter cheque number"
                  />
                </div>
                <div>
                  <Label htmlFor="settle-cheque-date">Cheque Date</Label>
                  <Input
                    id="settle-cheque-date"
                    type="date"
                    value={settleCreditDialog.chequeDate}
                    onChange={(e) =>
                      setSettleCreditDialog((prev) => ({ ...prev, chequeDate: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="settle-cheque-bank">Bank</Label>
                  <Input
                    id="settle-cheque-bank"
                    value={settleCreditDialog.chequeBank}
                    onChange={(e) =>
                      setSettleCreditDialog((prev) => ({ ...prev, chequeBank: e.target.value }))
                    }
                    placeholder="Bank on the cheque"
                  />
                </div>
              </div>
            )}
          </div>
          <DialogFooter className="mt-4 gap-2">
            <Button variant="outline" onClick={closeSettleCreditDialog} disabled={settlingCredit}>
              Cancel
            </Button>
            <Button onClick={handleSettleCreditWithMethod} disabled={!settleCreditReady || settlingCredit}>
              {settlingCredit ? 'Settling...' : 'Settle'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={markDepositedDialog.isOpen} onOpenChange={(open) => !open && closeMarkDepositedDialog()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {markDepositedDialog.cheques.length > 1
                ? `Deposit ${markDepositedDialog.cheques.length} cheques`
                : 'Mark cheque as deposited'}
            </DialogTitle>
            <DialogDescription>
              {markDepositedDialog.cheques.length > 1
                ? `Total ${formatCurrency(sumChequeAmounts(markDepositedDialog.cheques))}. They will move to floating until realized or bounced.`
                : 'Record that the cheque has been deposited. It will move to floating until realized or bounced.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {markDepositedDialog.cheques.length > 1 && (
              <div className="max-h-40 overflow-y-auto rounded-md border text-sm">
                {markDepositedDialog.cheques.map((cheque) => (
                  <div key={cheque.ChequePaymentID} className="flex justify-between gap-2 px-3 py-1.5 border-b last:border-b-0">
                    <span>#{cheque.ChequeNumber} · {cheque.CustomerName}</span>
                    <span className="tabular-nums">{formatCurrency(cheque.Amount)}</span>
                  </div>
                ))}
              </div>
            )}
            <div>
              <Label htmlFor="mark-deposited-date">Deposited date</Label>
              <Input
                id="mark-deposited-date"
                type="date"
                value={markDepositedDialog.depositedDate}
                onChange={(e) =>
                  setMarkDepositedDialog((prev) => ({ ...prev, depositedDate: e.target.value }))
                }
              />
            </div>
            <div>
              <Label>Deposited to account</Label>
              <BankAccountSelect
                value={markDepositedDialog.bankAccountId}
                onChange={(value) =>
                  setMarkDepositedDialog((prev) => ({ ...prev, bankAccountId: value }))
                }
                placeholder="Select deposit bank account"
              />
            </div>
          </div>
          <DialogFooter className="mt-4 gap-2">
            <Button variant="outline" onClick={closeMarkDepositedDialog}>
              Cancel
            </Button>
            <Button
              onClick={handleMarkChequeDeposited}
              disabled={!markDepositedDialog.bankAccountId || !markDepositedDialog.depositedDate || chequeActionBusy}
            >
              {chequeActionBusy
                ? 'Saving...'
                : markDepositedDialog.cheques.length > 1
                  ? `Deposit ${markDepositedDialog.cheques.length} cheques`
                  : 'Mark deposited'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={realizeDialog.isOpen} onOpenChange={(open) => !open && closeRealizeDialog()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {realizeDialog.cheques.length > 1
                ? `Realize ${realizeDialog.cheques.length} cheques`
                : 'Realize cheque'}
            </DialogTitle>
            <DialogDescription>
              {realizeDialog.cheques.length === 1
                ? `Cheque #${realizeDialog.cheques[0].ChequeNumber} for ${realizeDialog.cheques[0].CustomerName} — ${formatCurrency(realizeDialog.cheques[0].Amount)}.`
                : `Total ${formatCurrency(sumChequeAmounts(realizeDialog.cheques))}.`}{' '}
              Enter the date the bank actually realized it. The cashbook uses this date.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {realizeDialog.cheques.length > 1 && (
              <div className="max-h-40 overflow-y-auto rounded-md border text-sm">
                {realizeDialog.cheques.map((cheque) => (
                  <div key={cheque.ChequePaymentID} className="flex justify-between gap-2 px-3 py-1.5 border-b last:border-b-0">
                    <span>
                      #{cheque.ChequeNumber} · {cheque.CustomerName}
                      {cheque.DepositBankAccountName ? ` · ${cheque.DepositBankAccountName}` : ''}
                    </span>
                    <span className="tabular-nums">{formatCurrency(cheque.Amount)}</span>
                  </div>
                ))}
              </div>
            )}
            <div>
              <Label htmlFor="realized-date">Realized date</Label>
              <Input
                id="realized-date"
                type="date"
                value={realizeDialog.realizedDate}
                max={format(new Date(), 'yyyy-MM-dd')}
                onChange={(e) =>
                  setRealizeDialog((prev) => ({ ...prev, realizedDate: e.target.value }))
                }
              />
            </div>
          </div>
          <DialogFooter className="mt-4 gap-2">
            <Button variant="outline" onClick={closeRealizeDialog} disabled={chequeActionBusy}>
              Cancel
            </Button>
            <Button
              onClick={handleRealizeCheques}
              disabled={!realizeDialog.realizedDate || chequeActionBusy}
            >
              {chequeActionBusy
                ? 'Saving...'
                : realizeDialog.cheques.length > 1
                  ? `Realize ${realizeDialog.cheques.length} cheques`
                  : 'Realize'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation Dialog */}
      <Dialog
        open={
          confirmDialog.isOpen &&
          confirmDialog.type !== 'delete_cheque' &&
          confirmDialog.type !== 'delete_credit' &&
          confirmDialog.type !== 'delete_opening_balance'
        }
        onOpenChange={closeConfirmDialog}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{confirmDialog.title}</DialogTitle>
            <DialogDescription>
              {confirmDialog.description}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4 gap-2">
            <Button
              variant="outline"
              onClick={closeConfirmDialog}
            >
              Cancel
            </Button>
            <Button 
              variant="default"
              onClick={handleConfirmAction}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={
          confirmDialog.isOpen &&
          (confirmDialog.type === 'delete_cheque' ||
            confirmDialog.type === 'delete_credit' ||
            confirmDialog.type === 'delete_opening_balance')
        }
        onOpenChange={closeConfirmDialog}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-red-500" />
              {confirmDialog.title}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                <p>{confirmDialog.description}</p>
                {confirmDialog.paymentDetails && (
                  <div className="mt-2 p-3 bg-gray-50 rounded">
                    <p><strong>Customer:</strong> {confirmDialog.paymentDetails.customerName}</p>
                    <p><strong>Amount:</strong> {formatCurrency(confirmDialog.paymentDetails.amount || 0)}</p>
                    {confirmDialog.paymentDetails.chequeNumber && (
                      <>
                        <p><strong>Cheque #:</strong> {confirmDialog.paymentDetails.chequeNumber}</p>
                        <p><strong>Bank:</strong> {confirmDialog.paymentDetails.bank}</p>
                      </>
                    )}
                    {confirmDialog.paymentDetails.dueDate && (
                      <p><strong>Due Date:</strong> {format(new Date(confirmDialog.paymentDetails.dueDate), 'yyyy-MM-dd')}</p>
                    )}
                  </div>
                )}
                {confirmDialog.type === 'delete_opening_balance' ? (
                  <p className="mt-2 text-sm font-medium text-red-600">
                    The record cannot be recovered - you would need to add it again manually.
                  </p>
                ) : (
                  <>
                    <p className="mt-2 text-sm text-orange-600">
                      <strong>Warning:</strong> This action will:
                    </p>
                    <ul className="mt-1 text-sm text-orange-600 list-disc list-inside">
                      <li>Permanently delete the payment and associated sale</li>
                      <li>Restore product quantities to inventory</li>
                      <li>Remove all related payment records</li>
                      <li>Delete the entire invoice from the system</li>
                    </ul>
                    <p className="mt-2 text-sm font-medium text-red-600">
                      This action cannot be undone.
                    </p>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmAction}
              className="bg-red-600 hover:bg-red-700"
              disabled={processingIds.has(confirmDialog.paymentId || '')}
            >
              {processingIds.has(confirmDialog.paymentId || '')
                ? 'Deleting...'
                : confirmDialog.type === 'delete_opening_balance'
                  ? 'Delete Opening Balance'
                  : 'Delete Payment & Sale'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CreditBalanceReportDialog
        open={creditReportOpen}
        onOpenChange={setCreditReportOpen}
        customers={customers}
      />

      <CustomCreditSettlementDialog
        open={customSettlementOpen}
        onOpenChange={setCustomSettlementOpen}
        onSuccess={fetchPendingPayments}
      />
    </>
  );
};

export default PaymentManagement;