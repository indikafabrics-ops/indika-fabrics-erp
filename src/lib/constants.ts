export type UserRole = 'ADMIN' | 'OFFICE' | 'SALESMAN' | 'CUSTOMER' | 'SHOWROOM';

export type MenuKey =
  | 'dashboard'
  | 'grn'
  | 'cutting'
  | 'production'
  | 'storeroom'
  | 'readystock'
  | 'catalog'
  | 'costing'
  | 'networth'
  | 'tailor'
  | 'reports'
  | 'analysis'
  | 'trading'
  | 'records'
  | 'approvals'
  | 'security'
  | 'settings'
  | 'yearclosing'
  | 'guide'
  | 'orders'
  | 'orderform'
  | 'orderreports'
  | 'masters';

export const ALL_MENU_KEYS: MenuKey[] = [
  'dashboard',
  'grn',
  'cutting',
  'production',
  'storeroom',
  'readystock',
  'catalog',
  'costing',
  'networth',
  'tailor',
  'reports',
  'analysis',
  'trading',
  'records',
  'approvals',
  'security',
  'settings',
  'yearclosing',
  'guide',
  'orders',
  'orderform',
  'orderreports',
  'masters'
];

export const MENU_ITEMS: { key: MenuKey; label: string; title: string; roles: UserRole[] }[] = [
  { key: 'dashboard', label: '🏠 Dashboard Overview', title: 'Pommys Garment ERP — Executive Dashboard', roles: ['ADMIN', 'OFFICE'] },
  { key: 'grn', label: '📥 Purchase & Opening Stock', title: 'Purchase GRN, Opening & Trading Stock', roles: ['ADMIN', 'OFFICE'] },
  { key: 'cutting', label: '✂️ Fabric Issue & Cutting', title: 'Fabric Issue & Cutting Module', roles: ['ADMIN', 'OFFICE'] },
  { key: 'tailor', label: '🧵 Tailor Ledger & Jobwork', title: 'Tailor & Stitching Job-Work Ledger', roles: ['ADMIN', 'OFFICE'] },
  { key: 'production', label: '🏭 Production WIP', title: 'Live Production Tracking (WIP)', roles: ['ADMIN', 'OFFICE'] },
  { key: 'storeroom', label: '🏪 Store Room & Trims', title: 'Store Room, Accessories & Trims Stock', roles: ['ADMIN', 'OFFICE'] },
  { key: 'readystock', label: '👕 Ready Stock', title: 'Ready Stock (Godown)', roles: ['ADMIN', 'OFFICE'] },
  { key: 'orderform', label: '📝 Order Form', title: 'Order Form — Party / Showroom தேர்வு → Catalog → Order', roles: ['ADMIN', 'OFFICE', 'SALESMAN', 'CUSTOMER', 'SHOWROOM'] },
  { key: 'orders', label: '📋 Orders Desk', title: 'Orders Desk — Approve / Edit / Reject / Track (Customer / Showroom: என் Orders)', roles: ['ADMIN', 'OFFICE', 'SALESMAN', 'CUSTOMER', 'SHOWROOM'] },
  { key: 'trading', label: '📦 Busy Stock Upload', title: 'Busy Stock Upload & Showroom Stock (Entry / Edit / Delete)', roles: ['ADMIN', 'OFFICE'] },
  { key: 'costing', label: '🧮 Costing & Rate Fixer', title: 'Garment Costing & Wholesale/Retail Rate Fixer', roles: ['ADMIN'] },
  { key: 'records', label: '✏️ Edit / Delete Records', title: 'Edit / Delete Records (Admin Approval)', roles: ['ADMIN', 'OFFICE'] },
  { key: 'approvals', label: '✅ Approvals', title: 'Edit / Delete Approvals (Admin)', roles: ['ADMIN'] },
  { key: 'reports', label: '📊 Master Reports & Export', title: 'Stock Summary, Godown, Showroom, End-Bit/Damage & Supplier Reports', roles: ['ADMIN', 'OFFICE'] },
  { key: 'masters', label: '🗂️ Masters', title: 'Masters — Party, Supplier, Showroom, Product / Design (Add / Edit / Delete)', roles: ['ADMIN', 'OFFICE'] },
  { key: 'orderreports', label: '📈 Order Reports', title: 'Production Demand & Salesman-wise Order Reports', roles: ['ADMIN', 'OFFICE'] },
  { key: 'catalog', label: '📒 Salesman & Customer Catalog', title: 'Design Catalog & Sample Sheet', roles: ['ADMIN', 'OFFICE', 'SALESMAN', 'CUSTOMER', 'SHOWROOM'] },
  { key: 'analysis', label: '🔎 Search & Analysis', title: 'Search, Batch Timeline, Profit, Daily Summary', roles: ['ADMIN', 'OFFICE'] },
  { key: 'security', label: '🔐 Security & Admin', title: 'User Roles, Rights & User Manager', roles: ['ADMIN'] },
  { key: 'settings', label: '⚙️ Settings', title: 'Admin Settings', roles: ['ADMIN'] },
  { key: 'yearclosing', label: '📁 Year Closing & Backup', title: 'Financial Year Closing & Data Backup Center', roles: ['ADMIN'] },
  { key: 'guide', label: '📖 உதவி / Guide', title: 'உதவி / Guide', roles: ['ADMIN', 'OFFICE'] },
  { key: 'networth', label: '💰 Net Position (Admin)', title: 'Net Position — Stock, S.D, S.C, Fixed Assets, Loans, Bank & Cash', roles: ['ADMIN'] }
];

/** Dashboard + side menu are split so that Entry screens never get mixed up with Reports */
export type MenuGroup = 'main' | 'entry' | 'report' | 'admin';
export const MENU_GROUP: Record<MenuKey, MenuGroup> = {
  dashboard: 'main',
  grn: 'entry', cutting: 'entry', production: 'entry', storeroom: 'entry', readystock: 'entry', tailor: 'entry', costing: 'entry', trading: 'entry', records: 'entry', approvals: 'entry',
  reports: 'report', catalog: 'report', analysis: 'report',
  security: 'admin', settings: 'admin', yearclosing: 'admin', networth: 'admin', guide: 'admin', orders: 'entry', orderform: 'entry', orderreports: 'report', masters: 'entry'
};
/** Security (user / rights management) and Approvals (Admin's edit-delete approvals) stay Admin-only – giving them away would let a user raise his own rights or approve his own changes */
export const ADMIN_ONLY_MENUS: MenuKey[] = ['security', 'approvals', 'settings'];
export const GROUP_TITLE: Record<MenuGroup, string> = { main: '', entry: '✍️ ENTRY', report: '📊 REPORT', admin: '⚙️ ADMIN' };

export const LOGIN_TABS: { role: UserRole; label: string; subtitle: string; badgeBg: string; badgeColor: string }[] = [
  { role: 'ADMIN', label: '🛡️ Admin', subtitle: 'Admin Portal Login', badgeBg: '#fee2e2', badgeColor: '#b91c1c' },
  { role: 'OFFICE', label: '🏢 Office', subtitle: 'Office Staff Portal Login', badgeBg: '#dbeafe', badgeColor: '#1d4ed8' },
  { role: 'SALESMAN', label: '👔 Salesman', subtitle: 'Salesman Portal Login', badgeBg: '#fef3c7', badgeColor: '#b45309' },
  { role: 'CUSTOMER', label: '🛍️ Customer', subtitle: 'Customer Catalog Login', badgeBg: '#dcfce7', badgeColor: '#15803d' },
  { role: 'SHOWROOM', label: '🏬 Showroom', subtitle: 'Showroom Indent Login', badgeBg: '#ede9fe', badgeColor: '#6d28d9' }
];

export interface ShowroomRecord {
  id?: number;
  showroom_name: string;
  address?: string;
  phone?: string;
}

export type OpeningStageType =
  | 'FABRIC'
  | 'CUTPARTS'
  | 'WIP'
  | 'QC'
  | 'PACKING'
  | 'READY_GODOWN'
  | 'READY_SHOWROOM'
  | 'TRADING'
  | 'END_BIT'
  | 'DAMAGE';

export interface OpeningBulkRow {
  stage: OpeningStageType;
  model: string;
  designNo: string;
  color: string;
  qty: string;
  rate: string;
  /** MRP (printed price) – kept per size with the selling rate */
  mrp?: string;
  /** Ready Godown division: Main / Online / Existing / Others */
  cat?: string;
  showroom: string;
  batchCode: string;
  localName?: string;
  size?: string;
  fit?: string;
  material?: string;
  color2?: string;
  photo?: File | null;
}

export const PRESET_FITS = ['Regular', 'Loose', 'Slim', 'Free Size'];

export const WIP_STAGES = ['Cutting', 'Stitching', 'QC Check', 'Packing'];

export const DEFAULT_MODELS = ['Nighty', 'Night Suit', 'Kurti'];
export const PRESET_COLORS = ['Assorted', 'Black', 'White', 'Red', 'Blue', 'Green', 'Yellow', 'Pink', 'Maroon', 'Navy', 'Grey', 'Brown', 'Orange', 'Purple', 'Cream', 'Multi'];
export const PRESET_SIZES = ['Free', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL'];
export const TRIM_UNITS = ['Mtr', 'Roll', 'Packet', 'Pcs', 'Kg', 'Box'];
export const GST_OPTIONS = ['0', '5', '12', '18'];

export const GST_REGEX = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
