import { getLang } from './i18n';

export type UserRole = 'ADMIN' | 'OFFICE' | 'SALESMAN' | 'CUSTOMER' | 'SHOWROOM';

export type MenuKey =
  | 'dashboard'
  | 'grn'
  | 'cutting'
  | 'production'
  | 'storeroom'
  | 'readystock'
  | 'catalog'
  | 'catphotos'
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
  | 'stockplan'
  | 'datafix'
  | 'masters';

export const ALL_MENU_KEYS: MenuKey[] = [
  'dashboard',
  'grn',
  'cutting',
  'production',
  'storeroom',
  'readystock',
  'catalog',
  'catphotos',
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
  'stockplan',
  'datafix',
  'masters'
];

/** one menu entry whose label / title follow the chosen language (தமிழ் | English) */
const mi = (key: MenuKey, icon: string, ta: [string, string], en: [string, string], roles: UserRole[]) => ({
  key, roles,
  get label() { return `${icon} ${getLang() === 'en' ? en[0] : ta[0]}`; },
  get title() { return getLang() === 'en' ? en[1] : ta[1]; }
});

export const MENU_ITEMS: { key: MenuKey; label: string; title: string; roles: UserRole[] }[] = [
  mi('dashboard', '🏠', ['முகப்பு (டாஷ்போர்டு)', 'போம்மிஸ் கார்மெண்ட் ERP — முகப்புப் பலகை'], ['Dashboard', 'Pommys Garment ERP — Executive Dashboard'], ['ADMIN', 'OFFICE']),
  mi('grn', '📥', ['கொள்முதல் & தொடக்க இருப்பு', 'கொள்முதல் (GRN), தொடக்க இருப்பு, வர்த்தக இருப்பு'], ['Purchase & Opening Stock', 'Purchase GRN, Opening & Trading Stock'], ['ADMIN', 'OFFICE']),
  mi('cutting', '✂️', ['துணி வழங்கல் & கட்டிங்', 'துணி வழங்கல் & கட்டிங்'], ['Fabric Issue & Cutting', 'Fabric Issue & Cutting Module'], ['ADMIN', 'OFFICE']),
  mi('tailor', '🧵', ['தையல்காரர் கணக்கு & கூலி', 'தையல்காரர் & தையல் கூலிக் கணக்கு'], ['Tailor Ledger & Jobwork', 'Tailor & Stitching Job-Work Ledger'], ['ADMIN', 'OFFICE']),
  mi('production', '🏭', ['நடப்பு உற்பத்தி', 'நேரடி உற்பத்திக் கண்காணிப்பு'], ['Production WIP', 'Live Production Tracking (WIP)'], ['ADMIN', 'OFFICE']),
  mi('storeroom', '🏪', ['ஸ்டோர் ரூம் & டிரிம்ஸ்', 'ஸ்டோர் ரூம், துணைப் பொருட்கள் & டிரிம்ஸ் இருப்பு'], ['Store Room & Trims', 'Store Room, Accessories & Trims Stock'], ['ADMIN', 'OFFICE']),
  mi('readystock', '👕', ['தயார் ஸ்டாக்', 'தயார் ஸ்டாக் (கோடவுன்)'], ['Ready Stock', 'Ready Stock (Godown)'], ['ADMIN', 'OFFICE']),
  mi('orderform', '📝', ['ஆர்டர் படிவம்', 'ஆர்டர் படிவம் — பார்ட்டி / ஷோரூம் தேர்வு → கேட்லாக் → ஆர்டர்'], ['Order Form', 'Order Form — choose Party / Showroom → Catalog → Order'], ['ADMIN', 'OFFICE', 'SALESMAN', 'CUSTOMER', 'SHOWROOM']),
  mi('orders', '📋', ['ஆர்டர் மேசை', 'ஆர்டர் மேசை — அனுமதி / திருத்து / நிராகரி / கண்காணி (வாடிக்கையாளர் / ஷோரூம்: என் ஆர்டர்கள்)'], ['Orders Desk', 'Orders Desk — Approve / Edit / Reject / Track (Customer / Showroom: My Orders)'], ['ADMIN', 'OFFICE', 'SALESMAN', 'CUSTOMER', 'SHOWROOM']),
  mi('trading', '📦', ['பிஸி ஸ்டாக் பதிவேற்றம்', 'பிஸி ஸ்டாக் பதிவேற்றம் & ஷோரூம் ஸ்டாக் (சேர் / திருத்து / நீக்கு)'], ['Busy Stock Upload', 'Busy Stock Upload & Showroom Stock (Entry / Edit / Delete)'], ['ADMIN', 'OFFICE']),
  mi('costing', '🧮', ['காஸ்டிங் & விலை நிர்ணயம்', 'ஆடைச் செலவு & மொத்த / சில்லறை விலை நிர்ணயம்'], ['Costing & Rate Fixer', 'Garment Costing & Wholesale / Retail Rate Fixer'], ['ADMIN']),
  mi('records', '✏️', ['பதிவுகளைத் திருத்து / நீக்கு', 'பதிவுகளைத் திருத்து / நீக்கு (நிர்வாகி அனுமதியுடன்)'], ['Edit / Delete Records', 'Edit / Delete Records (Admin Approval)'], ['ADMIN', 'OFFICE']),
  mi('approvals', '✅', ['அனுமதிகள்', 'திருத்த / நீக்க அனுமதிகள் (நிர்வாகி)'], ['Approvals', 'Edit / Delete Approvals (Admin)'], ['ADMIN']),
  mi('stockplan', '🧭', ['ஸ்டாக் திட்டம்', 'ஸ்டாக் திட்டம் — கோடவுன் / ஷோரூம் வாரி நிலை, Lot, சைஸ், வயது, நிரப்புதல்'], ['Stock Plan', 'Stock Plan — status by Godown / Showroom, Lot, sizes, age, refill'], ['ADMIN']),
  mi('reports', '📊', ['முதன்மை அறிக்கைகள் & ஏற்றுமதி', 'ஸ்டாக் சுருக்கம், கோடவுன், ஷோரூம், எண்ட்-பிட் / சேதம் & சப்ளையர் அறிக்கைகள்'], ['Master Reports & Export', 'Stock Summary, Godown, Showroom, End-Bit/Damage & Supplier Reports'], ['ADMIN', 'OFFICE']),
  mi('masters', '🗂️', ['மாஸ்டர்கள்', 'மாஸ்டர்கள் — பார்ட்டி, சப்ளையர், ஷோரூம், பொருள் / டிசைன் (சேர் / திருத்து / நீக்கு)'], ['Masters', 'Masters — Party, Supplier, Showroom, Product / Design (Add / Edit / Delete)'], ['ADMIN', 'OFFICE']),
  mi('datafix', '🧹', ['திருத்த வேண்டிய பதிவுகள்', 'திருத்த வேண்டிய பதிவுகள் — விலை, சைஸ், பெயர், பேட்ச், உற்பத்தி, துணி'], ['Entries to fix', 'Entries to fix — price, size, name, batch, production, fabric'], ['ADMIN', 'OFFICE']),
  mi('orderreports', '📈', ['ஆர்டர் அறிக்கைகள்', 'உற்பத்தித் தேவை & விற்பனையாளர் வாரி ஆர்டர் அறிக்கைகள்'], ['Order Reports', 'Production Demand & Salesman-wise Order Reports'], ['ADMIN', 'OFFICE']),
  mi('catalog', '📒', ['கேட்லாக்', 'டிசைன் கேட்லாக் & மாதிரித் தாள்'], ['Catalog', 'Design Catalog & Sample Sheet'], ['ADMIN', 'OFFICE', 'SALESMAN', 'CUSTOMER', 'SHOWROOM']),
  mi('catphotos', '📷', ['கேட்லாக் படங்கள்', 'கேட்லாக் படங்கள் — பேட்ச் / உள்ளூர்ப் பெயர் படப் பதிவு'], ['Catalog Photos', 'Catalog Photos — Batch / Local Name photo entry'], ['ADMIN', 'OFFICE']),
  mi('analysis', '🔎', ['தேடல் & பகுப்பாய்வு', 'தேடல், பேட்ச் பயணம், லாபம், தினசரிச் சுருக்கம்'], ['Search & Analysis', 'Search, Batch Timeline, Profit, Daily Summary'], ['ADMIN', 'OFFICE']),
  mi('security', '🔐', ['பாதுகாப்பு & நிர்வாகம்', 'பயனர் பங்குகள், உரிமைகள் & பயனர் மேலாண்மை'], ['Security & Admin', 'User Roles, Rights & User Manager'], ['ADMIN']),
  mi('settings', '⚙️', ['அமைப்புகள்', 'நிர்வாகி அமைப்புகள்'], ['Settings', 'Admin Settings'], ['ADMIN']),
  mi('yearclosing', '📁', ['ஆண்டு முடிவு & காப்புப் பிரதி', 'நிதியாண்டு முடிவு & தரவுக் காப்புப் பிரதி மையம்'], ['Year Closing & Backup', 'Financial Year Closing & Data Backup Center'], ['ADMIN']),
  mi('guide', '📖', ['உதவி', 'உதவி'], ['Help / Guide', 'Help / Guide'], ['ADMIN', 'OFFICE']),
  mi('networth', '💰', ['நிகர நிலை (நிர்வாகி)', 'நிகர நிலை — ஸ்டாக், டெபாசிட், கடன், வங்கி & ரொக்கம்'], ['Net Position (Admin)', 'Net Position — Stock, S.D, S.C, Fixed Assets, Loans, Bank & Cash'], ['ADMIN']),
];

/** Dashboard + side menu are split so that Entry screens never get mixed up with Reports */
export type MenuGroup = 'main' | 'entry' | 'report' | 'admin';
export const MENU_GROUP: Record<MenuKey, MenuGroup> = {
  dashboard: 'main',
  grn: 'entry', cutting: 'entry', production: 'entry', storeroom: 'entry', readystock: 'entry', tailor: 'entry', costing: 'entry', trading: 'entry', records: 'admin', approvals: 'entry',
  reports: 'report', catalog: 'report', catphotos: 'entry', analysis: 'report',
  security: 'admin', settings: 'admin', yearclosing: 'admin', networth: 'admin', guide: 'admin', orders: 'entry', orderform: 'entry', orderreports: 'report', stockplan: 'report', datafix: 'entry', masters: 'entry'
};
/** Security (user / rights management) and Approvals (Admin's edit-delete approvals) stay Admin-only – giving them away would let a user raise his own rights or approve his own changes */
export const ADMIN_ONLY_MENUS: MenuKey[] = ['security', 'approvals', 'settings'];
export const GROUP_TITLE: Record<MenuGroup, string> = {
  main: '',
  get entry() { return getLang() === 'en' ? '✍️ ENTRY' : '✍️ பதிவு'; },
  get report() { return getLang() === 'en' ? '📊 REPORT' : '📊 அறிக்கை'; },
  get admin() { return getLang() === 'en' ? '⚙️ ADMIN' : '⚙️ நிர்வாகம்'; }
};

export const LOGIN_TABS: { role: UserRole; label: string; subtitle: string; badgeBg: string; badgeColor: string }[] = [
  { role: 'ADMIN', get label() { return getLang() === 'en' ? '🛡️ Admin' : '🛡️ நிர்வாகி'; }, get subtitle() { return getLang() === 'en' ? 'Admin Portal Login' : 'நிர்வாகி நுழைவு'; }, badgeBg: '#fee2e2', badgeColor: '#b91c1c' },
  { role: 'OFFICE', get label() { return getLang() === 'en' ? '🏢 Office' : '🏢 அலுவலகம்'; }, get subtitle() { return getLang() === 'en' ? 'Office Staff Portal Login' : 'அலுவலகப் பணியாளர் நுழைவு'; }, badgeBg: '#dbeafe', badgeColor: '#1d4ed8' },
  { role: 'SALESMAN', get label() { return getLang() === 'en' ? '👔 Salesman' : '👔 விற்பனையாளர்'; }, get subtitle() { return getLang() === 'en' ? 'Salesman Portal Login' : 'விற்பனையாளர் நுழைவு'; }, badgeBg: '#fef3c7', badgeColor: '#b45309' },
  { role: 'CUSTOMER', get label() { return getLang() === 'en' ? '🛍️ Customer' : '🛍️ வாடிக்கையாளர்'; }, get subtitle() { return getLang() === 'en' ? 'Customer Catalog Login' : 'வாடிக்கையாளர் கேட்லாக் நுழைவு'; }, badgeBg: '#dcfce7', badgeColor: '#15803d' },
  { role: 'SHOWROOM', get label() { return getLang() === 'en' ? '🏬 Showroom' : '🏬 ஷோரூம்'; }, get subtitle() { return getLang() === 'en' ? 'Showroom Indent Login' : 'ஷோரூம் இன்டென்ட் நுழைவு'; }, badgeBg: '#ede9fe', badgeColor: '#6d28d9' }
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
