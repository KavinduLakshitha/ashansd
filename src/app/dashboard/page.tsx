'use client';

import { useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line, Bar } from 'react-chartjs-2';
import axios from '@/lib/api/axios';
import { useAuth } from '../auth/auth-context';     
import { AlertCircle, Calendar as CalendarIcon, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { isAxiosError } from 'axios';
import { TooltipItem } from 'chart.js';
import { formatMetricTons } from '@/lib/formatMetricTons';
import CalendarNotesWidget from '@/components/CalendarNotesWidget';
import AccountBalanceCard from '@/components/AccountBalanceCard';
import { Button } from '@/components/ui/button';
import { format } from 'date-fns';

// Register ChartJS components
ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

interface SaleData {
  date: Date;
  orderCount: number;
  totalAmount: number;
  totalMetricTons: number;
  avgOrderValue: number;
  formattedDate: string;
  month: string;
  year: number;
  weekNumber: number;
}

interface GroupedSaleData {
  period: string;
  orderCount: number;
  totalAmount: number;
  totalMetricTons: number;
  avgOrderValue: number;
}

type ChartType = 'line' | 'bar';

const formatCurrency = (value: number): string => {
  return new Intl.NumberFormat('en-LK', {
    style: 'currency',
    currency: 'LKR',
    maximumFractionDigits: 0
  }).format(value);
};

const formatDate = (dateString: string): string => {
  const date = new Date(dateString);
  return `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}`;
};

const getWeekNumber = (d: Date): number => {
  const firstDayOfYear = new Date(d.getFullYear(), 0, 1);
  const pastDaysOfYear = (d.getTime() - firstDayOfYear.getTime()) / 86400000;
  return Math.ceil((pastDaysOfYear + firstDayOfYear.getDay() + 1) / 7);
};

const getYearOptions = (): number[] => {
  const currentYear = new Date().getFullYear();
  return Array.from({ length: 6 }, (_, i) => currentYear - i);
};

const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function StatCard({
  label,
  value,
  isLoading,
}: {
  label: string;
  value: string | number;
  isLoading: boolean;
}) {
  const valueRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = valueRef.current;
    if (!el || isLoading) return;

    const fitToWidth = () => {
      const maxSize = 24;
      const minSize = 11;
      let size = maxSize;
      el.style.fontSize = `${size}px`;
      while (el.scrollWidth > el.clientWidth && size > minSize) {
        size -= 0.5;
        el.style.fontSize = `${size}px`;
      }
    };

    fitToWidth();
    const observer = new ResizeObserver(fitToWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, isLoading]);

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardContent className="p-3 sm:p-4">
        <div className="text-xs sm:text-sm text-muted-foreground truncate" title={label}>
          {label}
        </div>
        {isLoading ? (
          <Skeleton className="h-7 w-24 mt-1" />
        ) : (
          <div
            ref={valueRef}
            className="mt-1 w-full min-h-7 font-bold tabular-nums tracking-tight leading-none whitespace-nowrap overflow-hidden"
            title={String(value)}
          >
            {value}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function SalesDashboard() {
  const [, setSalesData] = useState<SaleData[]>([]);
  const [groupedData, setGroupedData] = useState<GroupedSaleData[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ChartType>('line');
  const [overviewMode, setOverviewMode] = useState<'sales' | 'purchases'>('sales');
  const [totalOutstandingCredit, setTotalOutstandingCredit] = useState<number | null>(null);
  // Calendar panel on the right can be hidden; the sales trend then uses the full width.
  const [calendarHidden, setCalendarHidden] = useState<boolean>(false);
  
  const currentDate = new Date();
  const [selectedMonth, setSelectedMonth] = useState<number>(currentDate.getMonth());
  const [selectedYear, setSelectedYear] = useState<number>(currentDate.getFullYear());
  
  const { user } = useAuth();  

  const groupDataByDay = (data: SaleData[]): GroupedSaleData[] => {
    const groupedByDay: { [key: string]: GroupedSaleData } = {};
    
    data.forEach(item => {
      const formattedDate = formatDate(item.date.toString());
      
      if (!groupedByDay[formattedDate]) {
        groupedByDay[formattedDate] = {
          period: formattedDate,
          orderCount: 0,
          totalAmount: 0,
          totalMetricTons: 0,
          avgOrderValue: 0
        };
      }
      
      groupedByDay[formattedDate].orderCount += item.orderCount;
      groupedByDay[formattedDate].totalAmount += item.totalAmount;
      groupedByDay[formattedDate].totalMetricTons += item.totalMetricTons;
    });
    
    Object.keys(groupedByDay).forEach(key => {
      const group = groupedByDay[key];
      group.avgOrderValue = group.orderCount > 0 ? group.totalAmount / group.orderCount : 0;
    });
    
    return Object.values(groupedByDay).sort((a, b) => {
      const [aDay, aMonth] = a.period.split('/');
      const [bDay, bMonth] = b.period.split('/');
      
      if (aMonth !== bMonth) return parseInt(aMonth) - parseInt(bMonth);
      return parseInt(aDay) - parseInt(bDay);
    });
  };

  useEffect(() => {

    const getDateRange = (): { startDate: string; endDate: string } => {
      const startDate = new Date(selectedYear, selectedMonth, 1);
      const endDate = new Date(selectedYear, selectedMonth + 1, 0);
      return {
        startDate: format(startDate, 'yyyy-MM-dd'),
        endDate: format(endDate, 'yyyy-MM-dd'),
      };
    };

    const fetchSalesData = async () => {
      if (!user?.currentBusinessLine) {
        setError('Business line ID not found');
        setIsLoading(false);
        return;
      }
      
      setIsLoading(true);
      setError(null);
      try {
        const { startDate, endDate } = getDateRange();  
        const endpoint = overviewMode === 'sales' ? '/sales/daily-summary' : '/purchases/daily-summary';
        const response = await axios.get(endpoint, {
          params: {
            businessLineId: user.currentBusinessLine,
            startDate,
            endDate,
          }
        });
  
        const processedData = response.data.map((item: { date: string; orderCount: number; totalAmount: number; totalMetricTons?: number; avgOrderValue: number }) => {
          const date = new Date(item.date);
          return {
            ...item,
            date: date,
            formattedDate: formatDate(item.date),
            month: date.toLocaleString('default', { month: 'short' }),
            year: date.getFullYear(),
            weekNumber: getWeekNumber(date),
            orderCount: Number(item.orderCount || 0),
            totalAmount: Number(item.totalAmount || 0),
            totalMetricTons: Number(item.totalMetricTons || 0),
            avgOrderValue: Number(item.avgOrderValue || 0)
          };
        }).sort((a: SaleData & { totalMetricTons: number }, b: SaleData & { totalMetricTons: number }) => a.date.getTime() - b.date.getTime());
  
        setSalesData(processedData);
        
        const grouped = groupDataByDay(processedData);
        setGroupedData(grouped);
      } catch (err) {
        console.error('Error fetching sales data:', err);
        if (isAxiosError(err)) {
          setError(err.response?.data?.message || err.message || 'Failed to load sales data');
        } else {
          setError('Failed to load sales data');
        }
      } finally {
        setIsLoading(false);
      }
    };
  
    fetchSalesData();
  }, [user?.currentBusinessLine, selectedMonth, selectedYear, overviewMode]);

  useEffect(() => {
    const fetchOutstandingCredit = async () => {
      if (!user?.currentBusinessLine) {
        setTotalOutstandingCredit(null);
        return;
      }

      try {
        const response = await axios.get(`/payments/outstanding/${user.currentBusinessLine}`);
        setTotalOutstandingCredit(Number(response.data.totalOutstanding || 0));
      } catch (err) {
        console.error('Error fetching outstanding credit:', err);
        setTotalOutstandingCredit(null);
      }
    };

    fetchOutstandingCredit();
  }, [user?.currentBusinessLine]);

  useEffect(() => {
    // Read the saved choice after mount (localStorage is not available on the server).
    try {
      if (window.localStorage.getItem('dashboard-calendar-hidden') === '1') {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setCalendarHidden(true);
      }
    } catch {
      // Storage blocked — keep the calendar visible.
    }
  }, []);

  const toggleCalendar = () => {
    setCalendarHidden((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('dashboard-calendar-hidden', next ? '1' : '0');
      } catch {
        // Storage blocked — choice won't be remembered.
      }
      return next;
    });
  };

  const totalSales = groupedData.reduce((sum, period) => sum + period.totalAmount, 0);
  const totalOrders = groupedData.reduce((sum, period) => sum + period.orderCount, 0);
  const totalMetricTons = groupedData.reduce((sum, period) => sum + period.totalMetricTons, 0);
  
  const chartData = {
    labels: groupedData.map(item => item.period),
    datasets: [
      {
        label: overviewMode === 'sales' ? 'Sales (LKR)' : 'Purchases (LKR)',
        data: groupedData.map(item => item.totalAmount),
        backgroundColor: 'rgba(75, 85, 99, 0.5)',
        borderColor: 'rgba(31, 41, 55, 1)',
        borderWidth: 2,
        tension: 0.4,
        pointRadius: 3,
        pointBackgroundColor: 'rgba(17, 24, 39, 1)', 
        pointHoverRadius: 5,
        fill: true
      }
    ]
  };

  // Fixed chart options type
  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index' as const,
      intersect: false,
    },
    plugins: {
      legend: {
        position: 'top' as const,
        labels: {
          font: {
            family: 'Inter, sans-serif'
          }
        }
      },
      tooltip: {
        titleFont: {
          family: 'Inter, sans-serif'
        },
        bodyFont: {
          family: 'Inter, sans-serif'
        },
        callbacks: {
            label: function(tooltipItem: TooltipItem<'line' | 'bar'>) {
            let label = tooltipItem.dataset.label || '';
            if (label) {
              label += ': ';
            }
            if (tooltipItem.parsed.y !== null) {
              label += formatCurrency(tooltipItem.parsed.y);
            }
            return label;
          },
          afterLabel: function(context: TooltipItem<'line' | 'bar'>) {
            const dataIndex = context.dataIndex;
            const orderCount = groupedData[dataIndex]?.orderCount;
            return orderCount ? `Orders: ${orderCount}` : '';
          }
        }
      }
    },
    scales: {
      x: {
        display: true,
        title: {
          display: true,
          text: 'Day of Month',
          font: {
            family: 'Inter, sans-serif',
          }
        },
        ticks: {
          font: {
            family: 'Inter, sans-serif'
          }
        },
        grid: {
          color: 'rgba(229, 231, 235, 0.5)'
        }
      },
      y: {
        display: true,
        beginAtZero: true,
        title: {
          display: true,
          text: 'Amount (LKR)',
          font: {
            family: 'Inter, sans-serif',
            weight: 500
          }
        },
        ticks: {
          font: {
            family: 'Inter, sans-serif'
          },
          callback: function(tickValue: string | number) {
            return formatCurrency(Number(tickValue));
          }
        },
        grid: {
          color: 'rgba(229, 231, 235, 0.5)'
        }
      }
    }
  };

  return (
    <div
      className={`grid grid-cols-1 gap-4 min-h-0 xl:h-[calc(100dvh-3.5rem)] ${
        calendarHidden ? '' : 'xl:grid-cols-[minmax(0,1fr)_minmax(240px,280px)]'
      }`}
    >
      <Card className="shadow-md flex flex-col min-w-0 min-h-0 overflow-auto">
      <CardHeader className="p-4 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:justify-between lg:items-start">
          <div className="min-w-0">
            <CardTitle>{overviewMode === 'sales' ? 'Sales Overview' : 'Purchase Overview'}</CardTitle>
            <CardDescription>
              {overviewMode === 'sales' ? 'Sales performance analysis' : 'Purchase performance analysis'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={toggleCalendar}
              title={calendarHidden ? 'Show the calendar panel' : 'Hide the calendar panel'}
            >
              {calendarHidden ? (
                <PanelRightOpen className="h-4 w-4 mr-1" />
              ) : (
                <PanelRightClose className="h-4 w-4 mr-1" />
              )}
              {calendarHidden ? 'Show calendar' : 'Hide calendar'}
            </Button>
            <Select value={overviewMode} onValueChange={(value) => setOverviewMode(value as 'sales' | 'purchases')}>
              <SelectTrigger className="w-[120px] sm:w-[140px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sales">Sales</SelectItem>
                <SelectItem value="purchases">Purchases</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex flex-wrap items-center gap-2">
              <CalendarIcon className="w-4 h-4 shrink-0" />
              
              {/* Month selection */}
              <Select 
                value={selectedMonth.toString()} 
                onValueChange={(value) => setSelectedMonth(parseInt(value))}
              >
                <SelectTrigger className="w-[120px] sm:w-[140px]">
                  <SelectValue placeholder="Select month" />
                </SelectTrigger>
                <SelectContent>
                  {monthNames.map((month, index) => (
                    <SelectItem key={index} value={index.toString()}>
                      {month}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              
              {/* Year selection */}
              <Select 
                value={selectedYear.toString()} 
                onValueChange={(value) => setSelectedYear(parseInt(value))}
              >
                <SelectTrigger className="w-[90px] sm:w-[100px]">
                  <SelectValue placeholder="Select year" />
                </SelectTrigger>
                <SelectContent>
                  {getYearOptions().map((year) => (
                    <SelectItem key={year} value={year.toString()}>
                      {year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col">
        {error ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : (
          <>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11.5rem),1fr))] gap-3 mb-6">
              <StatCard
                label={overviewMode === 'sales' ? 'Total Sales' : 'Total Purchases'}
                value={formatCurrency(totalSales)}
                isLoading={isLoading}
              />
              <StatCard
                label="Total Metric Tons"
                value={formatMetricTons(totalMetricTons)}
                isLoading={isLoading}
              />
              <StatCard
                label={overviewMode === 'sales' ? 'Total Orders' : 'Total Purchase Orders'}
                value={totalOrders}
                isLoading={isLoading}
              />
              <StatCard
                label="Total Outstanding Credit"
                value={formatCurrency(totalOutstandingCredit ?? 0)}
                isLoading={totalOutstandingCredit === null}
              />
              <AccountBalanceCard businessLineId={user?.currentBusinessLine} />
            </div>

            <Tabs defaultValue="line" value={activeTab} onValueChange={(value) => setActiveTab(value as ChartType)} className="flex-1 flex flex-col min-w-0">
              <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                <h3 className="text-base sm:text-lg font-medium min-w-0">
                  {monthNames[selectedMonth]} {selectedYear} {overviewMode === 'sales' ? 'Sales' : 'Purchase'} Trend
                </h3>
                <TabsList>
                  <TabsTrigger value="line">Line</TabsTrigger>
                  <TabsTrigger value="bar">Bar</TabsTrigger>
                </TabsList>
              </div>

              {isLoading ? (
                <Skeleton className="flex-1 w-full min-h-[300px]" />
              ) : groupedData.length === 0 ? (
                <div className="flex-1 flex justify-center items-center border border-dashed rounded-md min-h-[300px]">
                  <div className="text-center">
                    <p className="text-muted-foreground">No {overviewMode} data available for this period</p>
                  </div>
                </div>
              ) : (
                <div className="flex-1" style={{ height: '400px', position: 'relative' }}>
                  <TabsContent value="line" className="h-full absolute inset-0">
                    <Line 
                      key={`line-${selectedMonth}-${selectedYear}`} 
                      data={chartData} 
                      options={chartOptions} 
                      height="100%"
                    />
                  </TabsContent>
                  <TabsContent value="bar" className="h-full absolute inset-0">
                    <Bar 
                      key={`bar-${selectedMonth}-${selectedYear}`} 
                      data={chartData} 
                      options={chartOptions} 
                      height="100%"
                    />
                  </TabsContent>
                </div>
              )}
            </Tabs>
          </>
        )}
      </CardContent>
    </Card>

      {!calendarHidden && (
        <div className="min-h-[420px] xl:min-h-0 xl:h-full xl:max-w-[280px] min-w-0 overflow-hidden">
          <CalendarNotesWidget />
        </div>
      )}
    </div>
  );
}