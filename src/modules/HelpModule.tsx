import { useState } from 'react';
import type { MenuKey } from '../lib/constants';
import { styles } from '../components/ui';
import { tr } from '../lib/i18n';

interface Section { key: MenuKey | 'all'; icon: string; title: string; steps: string[]; tips?: string[] }

const SECTIONS: Section[] = [
  {
    key: 'all', icon: '🧭', title: tr('முழு ஓட்டம் (முதலில் இதைப் படியுங்கள்)', 'Full flow (read this first)'),
    steps: [
      tr('துணி வாங்கினால் → "Purchase & Opening Stock"-ல் Bill பதிவு (GRN).', 'When you buy fabric → record the bill (GRN) in "Purchase & Opening Stock".'),
      tr('துணியை வெட்டினால் → "Fabric Issue & Cutting"-ல் Cutting பதிவு. துணி Stock தானாகக் குறையும்.', 'When you cut fabric → record the cutting in "Fabric Issue & Cutting". Fabric stock reduces automatically.'),
      tr('தைக்கக் கொடுத்தால் → "Tailor Ledger"-ல் தையல்காரர் பெயர் + Batch தேர்வு.', 'When you give work to a tailor → choose the tailor name + batch in "Tailor Ledger".'),
      tr('தையல் நிலை மாறும்போது → "Production WIP"-ல் "Move to ..." அழுத்தவும். கடைசி நிலை முடிந்தால் ஆடை Godown Ready Stock-க்குப் போகும்.', 'When the stitching stage changes → press "Move to ..." in "Production WIP". When the last stage is done, the garments go to Godown Ready Stock.'),
      tr('கடைக்கு அனுப்பினால் → "Ready Stock"-ல் Transfer.', 'When you send goods to a shop → Transfer in "Ready Stock".'),
      tr('கடையில் விற்றால் → அதே பக்கத்தில் Sale பதிவு (அல்லது Busy Report-ஐ Import).', 'When the shop sells → record a Sale on the same page (or import the Busy report).'),
      tr('இருப்பு, விற்பனை, குறைவான Design பார்க்க → "Master Reports".', 'To see stock, sales and low-stock designs → "Master Reports".')
    ],
    tips: [tr('எல்லா இடத்திலும் முடிந்தவரை பட்டியலிலிருந்து தேர்வு செய்யுங்கள்; புதிய பெயர் மட்டும் "+ New" அழுத்தித் தட்டச்சு செய்யுங்கள்.', 'Everywhere, pick from the list as far as possible; press "+ New" and type only for a genuinely new name.'), tr('ஒரே பெயரை வெவ்வேறு எழுத்துப்பிழையில் தட்டச்சு செய்யாதீர்கள்; அப்போது Report-ல் தனித்தனியாகப் பிரியும்.', 'Do not type the same name with different spellings; they will split into separate lines in reports.')]
  },
  {
    key: 'all', icon: '🏷️', title: tr('Stock Godown பெயர்கள் & Local Name Photo', 'Stock Godown names & Local Name photo'),
    steps: [
      tr('Central Godown மூன்று பிரிவுகளாக: Stock Godown-1 (முன்பு Main), Stock Godown-2 (முன்பு Existing), Stock Godown-3 (முன்பு Others); இவற்றுடன் Online Stock தனி.', 'Central Godown has three sections: Stock Godown-1 (formerly Main), Stock Godown-2 (formerly Existing), Stock Godown-3 (formerly Others); Online Stock is separate.'),
      tr('Salesman / Customer Order Form-ல் Online Stock-உம் Showroom Stock-உம் தெரியாது; Staff-க்கு மட்டும் தெரியும்.', 'Salesman / Customer Order Forms do not show Online Stock or Showroom Stock; only staff can see them.'),
      tr('Catalog-ல் ஒவ்வொரு Local Name-க்கும் தனி Photo ஏற்றலாம் (📷). Local Name Photo இல்லையென்றால் அந்த Batch / Design-ன் Photo காட்டப்படும்; "Photo இல்லாதவை மட்டும்" Filter-ல் எவற்றுக்கு Photo வேண்டும் என்று பார்க்கலாம்.', 'In the Catalog you can upload a separate photo for each Local Name (📷). If a Local Name has no photo, that batch / design\'s photo is shown; use the "Without photo only" filter to see which ones need photos.'),
      tr('Costing & Rate Fixer → "🧮 Rate Fixer": Rate கணக்கிட்டபின் அதே பக்கத்திலேயே Design Master-ல் Price (Wholesale) / MRP (Retail) சேமிக்கலாம்; Size வாரியாகவும் சேமிக்கலாம்.', 'Costing & Rate Fixer → "🧮 Rate Fixer": after calculating the rate you can save Price (Wholesale) / MRP (Retail) in Design Master on the same page, also size-wise.')
    ]
  },
  {
    key: 'grn', icon: '📥', title: tr('Purchase GRN (துணி வாங்கிய Bill)', 'Purchase GRN (fabric purchase bill)'),
    steps: [
      '"Purchase & Opening Stock" → "Purchase & GRN Entry".',
      tr('Supplier-ஐப் பட்டியலிலிருந்து தேர்வு செய்யுங்கள். ஊர், GST தானாக நிரம்பும். புதிய Supplier என்றால் "+ New".', 'Choose the supplier from the list. Town and GST fill in automatically. For a new supplier press "+ New".'),
      tr('Bill எண், Bill தேதி போடுங்கள். Bill படம்/PDF இருந்தால் ஏற்றினால் விவரங்கள் தானாக நிரம்பும் (சரிபார்த்துக்கொள்ளுங்கள்).', 'Enter the bill number and bill date. If you upload a bill image / PDF the details fill in automatically (please verify them).'),
      tr('ஒவ்வொரு துணிக்கும் ஒரு வரி: Item தேர்ந்தால் Quality, Width, Rate தானாக வரும். Design, Color தேர்வு செய்து Meters போடுங்கள்.', 'One line per fabric: choosing the item brings Quality, Width and Rate automatically. Choose Design and Color and enter the Meters.'),
      tr('Damage / Shortage / Return இருந்தால் மட்டும் அந்தக் கட்டத்தில் போடுங்கள்.', 'Enter Damage / Shortage / Return in that box only if there is any.'),
      tr('விலை கடந்த முறையை விட அதிகமானால் மஞ்சள் எச்சரிக்கை வரும்; சரிபார்க்கவும்.', 'If the price is higher than last time a yellow warning appears; please check.'),
      tr('கடைசியில் Save. அதே Bill எண் ஏற்கனவே இருந்தால் எச்சரிக்கும்.', 'Finally Save. If the same bill number already exists you are warned.')
    ],
    tips: [tr('ஒரு Bill-ல் பல துணிகள் இருந்தால் "+ Add Row" அழுத்தவும்.', 'If a bill has several fabrics press "+ Add Row".')]
  },
  {
    key: 'grn', icon: '📊', title: tr('பழைய Stock-ஐ Excel-ல் ஏற்றுதல் (ஒரே ஒரு முறை)', 'Loading old stock from Excel (only once)'),
    steps: [
      '"Purchase & Opening Stock" → "Quick Opening & Trading Stock".',
      tr('"⬇️ Template" அழுத்தி கோப்பை எடுங்கள்.', 'Press "⬇️ Template" to get the file.'),
      tr('Excel-ல் உங்கள் பழைய Stock-ஐ நிரப்புங்கள். Stage: Fabric, Cutparts, WIP, Ready Godown, Ready Showroom, Trading, End Bit, Damage. Design எண்ணை மறக்காமல் எழுதுங்கள்.', 'Fill in your old stock in Excel. Stage: Fabric, Cutparts, WIP, Ready Godown, Ready Showroom, Trading, End Bit, Damage. Do not forget the design number.'),
      tr('"📊 Excel / CSV Upload" அழுத்தி அந்தக் கோப்பை ஏற்றுங்கள். வரிகள் கீழே வரும்; சரிபார்க்கலாம்.', 'Press "📊 Excel / CSV Upload" and upload that file. The rows appear below; you can verify them.'),
      tr('Photo சேர்க்க: படங்களை Design எண் பெயரில் சேமித்து (D-101.jpg) "📷 பல Photo ஒரே நேரத்தில்" அழுத்தி எல்லாவற்றையும் ஒரே முறை தேர்ந்தெடுக்கவும்.', 'To add photos: save the images named by design number (D-101.jpg), press "📷 Many photos at once" and select them all together.'),
      tr('எல்லாம் சரியாக இருந்தால் "Save All".', 'If everything is correct press "Save All".')
    ],
    tips: [tr('பழைய Stock-ஐ ஒரே ஒரு முறை மட்டும் ஏற்றுங்கள்; மீண்டும் ஏற்றினால் இரட்டிப்பாகும்.', 'Load the old stock only once; loading it again will double it.'), tr('முதலில் 5 வரிகளுடன் சோதித்துப் பாருங்கள்.', 'Test first with 5 rows.')]
  },
  {
    key: 'cutting', icon: '✂️', title: tr('Cutting பதிவு', 'Cutting entry'),
    steps: [
      tr('"Fabric Issue & Cutting" திறக்கவும். Batch எண் தானாக வரும்.', 'Open "Fabric Issue & Cutting". The batch number comes automatically.'),
      tr('எந்தத் துணியை வெட்டினீர்கள் என்று பட்டியலிலிருந்து தேர்வு செய்து, எத்தனை மீட்டர் எடுத்தீர்கள் என்று போடுங்கள் ("All" அழுத்தினால் முழுத் துணி).', 'Choose from the list which fabric you cut and enter how many meters you took (press "All" for the whole fabric).'),
      tr('Model தேர்வு செய்யுங்கள். முந்தைய Cutting-படி எத்தனை Piece வரும் என்ற கணிப்பு நீல நிறத்தில் வரும்.', 'Choose the model. An estimate of how many pieces to expect, based on earlier cuttings, appears in blue.'),
      tr('Model Photo சேர்க்கலாம் (விருப்பம்). ஒவ்வொரு Color-க்கும் தனிப் படம், "No. of Colours" எண்ணிக்கையும் விருப்பம்.', 'You can add a model photo (optional). A separate picture for each color, and the "No. of Colours" count, are optional.'),
      tr('Size தேர்ந்து Pieces போடுங்கள் (பல Size இருந்தால் வரிகளைச் சேர்க்கவும்).', 'Choose the size and enter the pieces (add rows if there are several sizes).'),
      tr('மீதித் துணி (End Bit) தானாகப் பரிந்துரைக்கப்படும்; சரியா என்று பார்த்து Save Batch.', 'The leftover fabric (End Bit) is suggested automatically; check it and Save Batch.')
    ],
    tips: [tr('கணிப்பை விட 30%க்கு மேல் Pieces போட்டால் "சரியா?" என்று கேட்கும்; எண்ணைச் சரிபாருங்கள்.', 'If you enter more than 30% above the estimate it asks "Are you sure?"; check the number.'), tr('இருப்பை விட அதிகத் துணி எடுக்க முடியாது.', 'You cannot take more fabric than the stock.')]
  },
  {
    key: 'production', icon: '🏭', title: tr('Production WIP (தையல் நிலைகள்)', 'Production WIP (stitching stages)'),
    steps: [
      tr('"Production WIP" திறந்தால் ஒவ்வொரு நிலையிலும் (Cutting, Stitching, QC, Packing) உள்ள Batch-கள் தெரியும்.', 'Opening "Production WIP" shows the batches in each stage (Cutting, Stitching, QC, Packing).'),
      tr('அடுத்த நிலைக்கு நகர்த்த: எத்தனை Pieces என்று போட்டு "Move to ..." அழுத்தவும். பாதி மட்டும் நகர்த்தலாம்; மீதி அதே நிலையில் இருக்கும்.', 'To move to the next stage: enter how many pieces and press "Move to ...". You can move only part; the rest stays in the same stage.'),
      tr('சேதமான துண்டுகள் இருந்தால் Damage என்று பதியுங்கள்.', 'If any pieces are damaged, record them as Damage.'),
      tr('Packing முடிந்து "Ready Stock"-க்கு நகர்த்தினால் ஆடை Godown Ready Stock-ல் சேரும்.', 'When packing is done and you move to "Ready Stock", the garments are added to Godown Ready Stock.')
    ]
  },
  {
    key: 'tailor', icon: '🧵', title: tr('Tailor Ledger (தையல்காரர் கணக்கு)', 'Tailor Ledger (tailor account)'),
    steps: [
      tr('"Tailor Ledger & Jobwork" திறக்கவும்.', 'Open "Tailor Ledger & Jobwork".'),
      tr('தையல்காரரைப் பட்டியலிலிருந்து தேர்ந்து, Batch-ஐத் தேர்வு செய்யுங்கள். Rate தானாக வரும்.', 'Choose the tailor from the list and then choose the batch. The rate comes automatically.'),
      tr('எத்தனை Pieces கொடுத்தீர்கள் என்று போட்டு Save (நிலை: Issued).', 'Enter how many pieces you gave and Save (status: Issued).'),
      tr('தைத்துத் திரும்ப வந்ததும் அந்த வரியில் "Received" என்று மாற்றுங்கள். தவறாக மாற்றினால் Undo உண்டு.', 'When the stitched pieces come back, change that row to "Received". There is an Undo if you change it by mistake.'),
      tr('Production Unit / இடம்: "🏭 Production Units" பொத்தானில் Unit-க்குப் பெயர் + இடம் வைக்கலாம், பெயர் மாற்றலாம். Issue செய்யும்போது Unit தேர்ந்தெடுக்கவும்.', 'Production unit / place: with the "🏭 Production Units" button you can give a unit a name + place, and rename it. Choose the unit when issuing.'),
      tr('Size தெரிந்தால் Size வாரி Pieces போடவும் (S–5XL, Free); தெரியாவிட்டால் மொத்த Pieces மட்டும்.', 'If the size is known enter pieces size-wise (S–5XL, Free); otherwise only the total pieces.'),
      tr('Ledger மேலே மொத்த Tailor / Pcs / Pending / Received எண்கள்; Tailor, Unit, From–To தேதி, Status வாரி Filter செய்யலாம்; Size வாரி மொத்தமும் தெரியும்.', 'At the top of the ledger are the totals for Tailor / Pcs / Pending / Received; you can filter by Tailor, Unit, From–To date and Status; size-wise totals are shown too.'),
      tr('"📊 Total Report" tab: Tailor வாரி, Unit வாரி, தேதி வாரி, Tailor × தேதி Report (From–To). சம்பளம் tab: Received ஆனவை, Tailor தேர்ந்தால் Advance கழிக்கலாம்.', '"📊 Total Report" tab: Tailor-wise, Unit-wise, Date-wise, Tailor × Date report (From–To). Salary tab: received items; if you select a tailor you can deduct advance.'),
      tr('எல்லாத் தேதிகளும் dd-mm-yyyy வடிவில் காட்டப்படும் (Print / WhatsApp / Excel-லும்).', 'All dates are shown in dd-mm-yyyy format (in Print / WhatsApp / Excel too).')
    ]
  },
  {
    key: 'storeroom', icon: '🏪', title: 'Store Room & Trims',
    steps: [
      tr('"Store Room & Trims" திறக்கவும்.', 'Open "Store Room & Trims".'),
      tr('Trim (பட்டன், ஜிப், லேஸ்...) வந்தால் IN, எடுத்தால் OUT என்று Item-ஐத் தேர்ந்து எண்ணிக்கை போடுங்கள்.', 'When Trim (buttons, zips, laces...) comes in choose IN, when taken choose OUT — select the item and enter the quantity.'),
      tr('குறைந்தபட்ச அளவு (Min Level) வைத்தால், குறையும்போது Dashboard-ல் எச்சரிக்கை வரும்.', 'If you set a minimum level, a warning appears on the Dashboard when stock falls below it.')
    ]
  },
  {
    key: 'readystock', icon: '👕', title: tr('Ready Stock, Showroom, விற்பனை', 'Ready Stock, Showroom, Sales'),
    steps: [
      tr('முதல் முறை: "Add Showroom" மூலம் கடைகளைச் சேர்க்கவும்.', 'First time: add the shops with "Add Showroom".'),
      tr('Godown-லிருந்து கடைக்கு அனுப்ப: Transfer பகுதியில் Batch, Showroom, Pieces தேர்வு செய்து Save.', 'To send from Godown to a shop: in the Transfer section choose Batch, Showroom and Pieces and Save.'),
      tr('கடையில் விற்றது / திரும்பியது / சேதம்: "Showroom Sale / Return / Damage" பகுதியில் Showroom + Item தேர்ந்து Type (Sold / Return / Damage), Pieces போடுங்கள்.', 'For sold / returned / damaged at the shop: in "Showroom Sale / Return / Damage" choose Showroom + Item, then the Type (Sold / Return / Damage) and enter pieces.'),
      tr('Busy-ல் விற்பனை பதிந்திருந்தால்: "📥 Busy Sales Import" திறந்து Busy Report-ஐ (Excel/CSV) ஏற்றுங்கள் → "முன்னோட்டம் காட்டு" → ✅ வரிகளை Import செய்.', 'If sales are recorded in Busy: open "📥 Busy Sales Import" and upload the Busy report (Excel/CSV) → "Show preview" → ✅ Import the lines.'),
      tr('Photo சேர்க்க: வரிசையில் 📷 Photo, அல்லது மேலே "📷 பல Photo ஒரே நேரத்தில்" (File பெயர் = Design எண்).', 'To add photos: 📷 Photo on the row, or "📷 Many photos at once" at the top (file name = design number).')
    ],
    tips: [tr('விற்பனையை "Sale" என்று பதிவு செய்தால்தான் Reports-ல் விற்பனை, Low Stock கணக்குகள் சரியாக வரும்.', 'Sales and low-stock figures in Reports are correct only when sales are recorded as "Sale".'), tr('Busy Import-ல் அதே கோப்பை மீண்டும் ஏற்றினாலும் இரட்டிப்பாகாது.', 'Uploading the same file again in Busy Import will not double it.')]
  },
  {
    key: 'catalog', icon: '📒', title: tr('Catalog (Salesman மாதிரி அட்டை)', 'Catalog (salesman sample card)'),
    steps: [
      tr('"Salesman & Customer Catalog" → "👕 Garments": Design வாரியாகப் படத்துடன் அட்டை தெரியும்.', '"Salesman & Customer Catalog" → "👕 Garments": cards with pictures appear design-wise.'),
      tr('தேடல் பெட்டியில் Model/Design தட்டச்சு செய்யலாம்; Color-ஐப் பட்டியலிலிருந்து தேர்ந்து வடிகட்டலாம்.', 'You can type Model/Design in the search box; choose a Color from the list to filter.'),
      tr('படத்தைத் தொட்டால் பெரிதாகும். "📲 WhatsApp-ல் பகிர்" அழுத்தினால் Design + Photo இணைப்பு வாடிக்கையாளருக்குச் செல்லும்.', 'Touch a picture to enlarge it. Pressing "📲 Share on WhatsApp" sends the design + photo link to the customer.'),
      tr('"🖨️ Print / PDF" அழுத்தினால் படங்களுடன் அச்சுத் தாள் வரும்; PDF ஆகச் சேமித்து WhatsApp-ல் அனுப்பலாம்.', 'Pressing "🖨️ Print / PDF" gives a printable sheet with pictures; save it as PDF and send on WhatsApp.')
    ]
  },
  {
    key: 'reports', icon: '📊', title: 'Reports',
    steps: [
      tr('"Master Reports & Export" திறந்து மேலே உள்ள tab-களைத் தேர்வு செய்யுங்கள்.', 'Open "Master Reports & Export" and choose the tabs at the top.'),
      tr('Stock Summary: Model/Design/Color வாரியாக Godown, Showroom இருப்பு.', 'Stock Summary: Godown and Showroom stock by Model/Design/Color.'),
      tr('Fabric Godown: துணி இருப்பும் மதிப்பும். End Bits & Damage: மீதித் துணி, சேதம்.', 'Fabric Godown: fabric stock and value. End Bits & Damage: leftover fabric and damage.'),
      tr('📈 Sales & Re-cut: Showroom வாரி விற்பனை, மீண்டும் Cut செய்ய வேண்டியவை, தேங்கிய Stock, தையல்காரர் கூலி, Cutting Yield.', '📈 Sales & Re-cut: showroom-wise sales, what to cut again, stagnant stock, tailor wages, cutting yield.'),
      tr('Supplier History: Supplier வாரி வாங்கிய விவரம். ஒவ்வொரு tab-லும் "Export Excel (CSV)" உண்டு.', 'Supplier History: purchase details supplier-wise. Every tab has "Export Excel (CSV)".')
    ]
  },
  {
    key: 'analysis', icon: '🔎', title: 'Search & Analysis, Print / PDF / WhatsApp',
    steps: [
      tr('Dashboard-ல் எந்த Card-ஐயும் Click செய்தால் அதன் பின்னாலுள்ள முழு விவரம் (Batch, Design, Color, Supplier…) வரும். அங்கே தேடலாம்.', 'Click any card on the Dashboard to see the full details behind it (Batch, Design, Color, Supplier…). You can search there.'),
      tr('எல்லா Report-லும் 🖨️ Print · 📄 PDF · 📲 WhatsApp · 📊 Excel பொத்தான்கள் உண்டு. PDF வேண்டுமானால் Print Window-ல் "Save as PDF" தேர்வு செய்யவும்.', 'Every report has 🖨️ Print · 📄 PDF · 📲 WhatsApp · 📊 Excel buttons. For a PDF choose "Save as PDF" in the print window.'),
      tr('Cutting-ல் ஒவ்வொரு Batch-க்கும் "Local Name" (உங்கள் பெயர்) தேர்வு செய்யலாம். அது Godown, Catalog, Reports-ல் Batch Code-உடன் வரும்.', 'In Cutting you can choose a "Local Name" (your own name) for each batch. It appears with the batch code in Godown, Catalog and Reports.'),
      tr('"Search & Analysis": Daily Summary (இன்று என்ன நடந்தது), Search + Batch Timeline (வாங்கியது முதல் விற்பனை வரை), Batch Profit, Supplier Account, எச்சரிக்கைகள், Barcode Label, Audit Log (Admin).', '"Search & Analysis": Daily Summary (what happened today), Search + Batch Timeline (from purchase to sale), Batch Profit, Supplier Account, alerts, barcode label, Audit Log (Admin).'),
      tr('Supplier / Showroom-க்கு Mobile எண் சேமித்திருந்தால் WhatsApp நேரடியாக அந்த எண்ணுக்குத் திறக்கும்.', 'If a mobile number is saved for the supplier / showroom, WhatsApp opens directly to that number.')
    ],
    tips: [tr('Barcode Label-ஐ Scan செய்தால் Batch Code Search பெட்டியில் விழும்.', 'Scanning a barcode label puts the batch code in the search box.'), tr('Dashboard-ல் 7 நாளுக்கு மேல் Backup எடுக்காவிட்டால் நினைவூட்டல் வரும்.', 'If no backup has been taken for over 7 days, a reminder appears on the Dashboard.')]
  },
  {
    key: 'records', icon: '✏️', title: 'Edit / Delete & Admin Approval',
    steps: [
      tr('"Edit / Delete Records" பக்கத்தில் Table தேர்வு செய்து, தேடி, வரியின் ✏️ Edit அல்லது 🗑️ Delete அழுத்தவும் (Ready Stock Godown பட்டியலிலும் இதே பொத்தான்கள் உண்டு).', 'On the "Edit / Delete Records" page choose a table, search, and press ✏️ Edit or 🗑️ Delete on the row (the Ready Stock Godown list has the same buttons).'),
      tr('Office / Salesman செய்தால் மாற்றம் உடனே நடக்காது. அது Admin Login-இல் "Approvals" பக்கத்தில் காத்திருக்கும். "என் கோரிக்கைகள்" பட்டியலில் நிலை தெரியும்.', 'When Office / Salesman does this the change does not happen immediately. It waits on the "Approvals" page in the Admin login. The status shows in the "My requests" list.'),
      tr('Admin "✅ Approve" அழுத்தினால் மட்டுமே Edit/Delete நடக்கும்; "❌ Reject" செய்தால் எதுவும் மாறாது. Admin செய்தால் உடனே நடக்கும்.', 'Edit/Delete happens only when Admin presses "✅ Approve"; if "❌ Reject" is pressed nothing changes. When Admin does it, it happens immediately.'),
      tr('Admin மெனுவில் காத்திருக்கும் கோரிக்கைகளின் எண்ணிக்கை சிவப்பு எண்ணாகத் தெரியும். Office பயனருக்கு இந்த மெனு தெரிய, Security-ல் "Edit / Delete Records" உரிமை கொடுக்கவும்.', 'The number of pending requests shows as a red number in the Admin menu. For an Office user to see this menu, give the "Edit / Delete Records" right in Security.')
    ],
    tips: [tr('நிறம் பல இருந்தால் "Assorted" தேர்வு செய்யலாம்; இரண்டு நிறம் என்றால் Color 2-ஐயும் தேர்வு செய்யுங்கள்.', 'If there are many colours you can choose "Assorted"; for two colours choose Color 2 as well.'), tr('Cutting-ல் Material, Fit, Price ஒரு முறை போட்டால் Godown, Catalog வரை தானாக வரும்.', 'Once Material, Fit and Price are entered in Cutting they flow automatically to Godown and Catalog.')]
  },
  {
    key: 'all', icon: '📏', title: tr('Size வாரியாக Qty, Rate / MRP, Photos, Colour Squares', 'Size-wise Qty, Rate / MRP, Photos, Colour Squares'),
    steps: [
      tr('Production WIP-ல் மேலே Cutting / Stitching / QC Check / Packing Tab-கள் உண்டு; ஒவ்வொரு Tab-லும் அந்த Stage-ன் Stock மட்டும் தெரியும்.', 'Production WIP has Cutting / Stitching / QC Check / Packing tabs at the top; each tab shows only the stock of that stage.'),
      tr('நகர்த்தும்போது ஒவ்வொரு Size-க்கும் தனிக் கட்டம் வரும் (எ.கா. M 5, L 2). எதுவும் உள்ளிடாவிட்டால் மீதமுள்ள முழு Qty நகரும்; Damage-ம் Size வாரியாக உள்ளிடலாம்.', 'When moving, a separate box appears for each size (e.g. M 5, L 2). If nothing is entered the whole remaining quantity moves; Damage can also be entered size-wise.'),
      tr('Godown → Showroom Transfer-லும் Size வாரியாக எத்தனை வேண்டுமானாலும் தேர்வு செய்யலாம். Showroom Sale / Return / Damage-லும் Size வாரியாக Qty; Rate & MRP தானாக வரும்; விற்பனை Slip-ஐ Print / WhatsApp செய்யலாம்.', 'In Godown → Showroom Transfer too you can choose any quantity size-wise. Showroom Sale / Return / Damage also takes Qty size-wise; Rate & MRP come automatically; the sales slip can be printed / sent on WhatsApp.'),
      tr('Cutting-ல் ஒவ்வொரு Size வரியிலும் "Size Rate ₹" மற்றும் "Size MRP ₹" தரலாம். காலியாக விட்டால் மேலே உள்ள பொது Selling Price / MRP பயன்படும். MRP தனி; Selling Rate தனி.', 'In Cutting you can give "Size Rate ₹" and "Size MRP ₹" on every size row. If left blank, the general Selling Price / MRP above is used. MRP is separate; selling rate is separate.'),
      tr('Product Photo: முதலில் 1 கட்டம்; "+ Add Photo" மூலம் Back, Side, Close-up (அதிகபட்சம் 4). Colour Squares: முதலில் 1; "+ Add Colour" (அதிகபட்சம் 50). ஒவ்வொன்றிலும் Fabric Photo அல்லது Colour பெயர் (Assorted-உம் உண்டு).', 'Product Photo: 1 box first; add Back, Side, Close-up with "+ Add Photo" (maximum 4). Colour Squares: 1 first; "+ Add Colour" (maximum 50). Each can have a fabric photo or a colour name (Assorted too).'),
      tr('Godown பட்டியலில் 🖼️ பொத்தானால் எந்த Design-க்கும் Photo / Colour Squares பின்னரும் சேர்க்கலாம். Catalog-ல் Photo வரிசை, Colour Square, MRP, Size Rate தெரியும்.', 'With the 🖼️ button in the Godown list you can add photos / colour squares to any design later. The Catalog shows the photo order, colour squares, MRP and size rate.'),
      tr('Busy Sales Import-ல் "Size column" இருந்தால் Size வாரியாகவே Stock குறையும்.', 'If the "Size column" is present in Busy Sales Import, stock reduces size-wise.'),
      tr('எந்தப் பக்கத்திலும் உள்ளே சென்றால் மேலே "← Back" பொத்தான் வரும்; Phone / Browser Back-உம் வேலை செய்யும்.', 'On any page you go into, a "← Back" button appears at the top; the phone / browser Back also works.')
    ],
    tips: [tr('பழைய Stock-க்கு Size விவரம் Cutting-ல் உள்ள Size விகிதத்தில் மதிப்பிடப்படும். "—" என்றால் Size தெரியாது.', 'For old stock the size details are estimated in the size ratio of Cutting. "—" means the size is unknown.')]
  },
  {
    key: 'security', icon: '🔐', title: tr('Security & Admin (Admin மட்டும்)', 'Security & Admin (Admin only)'),
    steps: [
      tr('புதிய பயனர்: பெயர், Mobile, Password, Role (Admin / Office / Salesman / Customer) தேர்ந்து சேர்க்கவும்.', 'New user: enter name, mobile, password and choose Role (Admin / Office / Salesman / Customer) and add.'),
      tr('Role-க்கு ஏற்ப எந்த Menu தெரிய வேண்டும் என்பது தானாக அமையும்.', 'Which menus are visible is set automatically according to the role.'),
      tr('Password மறந்தால்: அந்த நபரின் வரியில் Edit → புதிய Password போட்டுச் சேமிக்கவும். (பழைய Password-ஐப் பார்க்க முடியாது.)', 'If a password is forgotten: Edit that person\'s row → set a new password and save. (The old password cannot be viewed.)')
    ]
  },
  {
    key: 'yearclosing', icon: '📁', title: 'Year Closing & Backup',
    steps: [
      tr('வாரம் ஒருமுறை "Year Closing & Backup" திறந்து Backup (JSON) எடுத்துப் பாதுகாப்பான இடத்தில் வையுங்கள்.', 'Once a week open "Year Closing & Backup", take a backup (JSON) and keep it in a safe place.'),
      tr('ஆண்டு முடிவில் இதை எடுத்து வைத்துவிட்டு, புதிய ஆண்டுக்கு Opening Stock சரிபார்க்கவும்.', 'Take this at year end and keep it, then verify the opening stock for the new year.')
    ]
  },
  {
    key: 'trading', icon: '📦', title: tr('Busy Stock Upload (12 கடைகள்)', 'Busy Stock Upload (12 shops)'),
    steps: [
      tr('"📦 Busy Stock Upload" → ⬆️ Stock Upload: Busy-ல் இருந்து BCN-wise Stock Status (xlsx அல்லது CSV) கோப்பை, ஒரே நேரத்தில் பல கடை கோப்புகளாகவும் தேர்வு செய்யலாம்.', '"📦 Busy Stock Upload" → ⬆️ Stock Upload: choose the BCN-wise Stock Status (xlsx or CSV) file from Busy; files of many shops can be selected at once.'),
      tr('கடை பெயர், தேதி கோப்பின் மேல் வரிகளிலிருந்து தானாக எடுக்கப்படும். சரிபார்த்து (புதியது / மாறியது / நீக்கப்பட்டது) பின் Save செய்யவும்.', 'The shop name and date are taken automatically from the top rows of the file. Verify (new / changed / removed) and then Save.'),
      tr('தினமும் இந்த Stock Report மட்டும் ஏற்றினால் போதும். கடைசியாக ஏற்றிய file-ன் Stock தான் இறுதி Stock; பழையதை முழுவதும் மாற்றும் (சேராது). Sales Upload தேவையில்லை.', 'Uploading only this stock report daily is enough. The stock of the last uploaded file is the final stock; it fully replaces the old one (it does not add). No Sales Upload is needed.'),
      tr('பழைய தேதி உள்ள file ஏற்றப்படாது (இப்போதுள்ள Stock-ஐ விடப் பழையது என்று தடுக்கும்). Total பொருந்தவில்லை / எதிர்கால தேதி என்றாலும் Save ஆகாது.', 'A file with an older date will not upload (it is blocked as older than the current stock). It will also not save if the total does not match or the date is in the future.'),
      tr('🏬 Showroom Stock: Busy + ERP + கை Entry சேர்ந்த Stock, Entry / Edit / Delete இங்கே.', '🏬 Showroom Stock: stock combining Busy + ERP + manual entries; Entry / Edit / Delete are here.'),
      tr('📅 Upload நிலை: எந்தக் கடையின் Stock எவ்வளவு நாள் பழையது என்று காட்டும்.', '📅 Upload status: shows how many days old each shop\'s stock is.'),
      tr('📦 Stock Report: கடை வாரி / Item → Size → Colour வாரி Stock, Cost, MRP, Margin.', '📦 Stock Report: shop-wise / Item → Size → Colour-wise stock, cost, MRP, margin.')
    ],
    tips: [tr('Cost = Sales Price −20%; Sales Price இல்லையெனில் MRP × 50%.', 'Cost = Sales Price −20%; if there is no Sales Price, MRP × 50%.')]
  },
  {
    key: 'costing', icon: '📋', title: 'Cost Sheet & Stock Value (Cloth → Ready Goods)',
    steps: [
      tr('"Costing & Rate Fixer" → 📋 Cost Sheet: Model தேர்வு செய்து Consumption (Meter/Pc) மற்றும் Cloth Rate போடவும்.', '"Costing & Rate Fixer" → 📋 Cost Sheet: choose the model and enter consumption (Meter/Pc) and cloth rate.'),
      tr('Cut to Pack வரிசையில் (Cutting, Assorting, Stitching, Overlock, Label, Button, Tag, Packing, Freight…) ஒவ்வொன்றுக்கும் ₹/Pc போடவும். ஒவ்வொரு வரியும் எந்த Stage-க்கு உரியது என்பதைத் தேர்வு செய்யலாம்.', 'In the Cut to Pack sequence (Cutting, Assorting, Stitching, Overlock, Label, Button, Tag, Packing, Freight…) enter ₹/Pc for each. You can choose which stage each line belongs to.'),
      tr('Cloth + Cut to Pack = Costing. சேமித்தால் Master Reports → 💰 Stock Value மற்றும் Production Stage Report-ல் Value தானாக வரும்.', 'Cloth + Cut to Pack = Costing. Once saved, the value appears automatically in Master Reports → 💰 Stock Value and the Production Stage Report.'),
      tr('Value Stage வாரி கூடும்: Cloth → Cut Parts (Cloth + Cutting) → Stitching → QC → Packing → Ready Goods (Overhead சேர்த்து முழு Cost).', 'Value builds up stage by stage: Cloth → Cut Parts (Cloth + Cutting) → Stitching → QC → Packing → Ready Goods (full cost including overhead).'),
      tr('Cost Sheet இல்லாத Model-க்கு Value இப்படி வரும்: (1) Production Stage-ல் உள்ள Batch → Cutting-ல் எடுத்த துணியின் தொகை (Meter × Rate); (2) Opening Stock (batch OPN-…) மட்டும் → Selling Price − 20%. புதிய Item-க்கு Cost Sheet போட்டால் போதும். "அடிப்படை" column-ல் எது பயன்பட்டது என்று தெரியும்.', 'For a model without a Cost Sheet the value comes like this: (1) a batch in a Production stage → the value of fabric taken in Cutting (Meter × Rate); (2) only Opening Stock (batch OPN-…) → Selling Price − 20%. For a new item it is enough to add a Cost Sheet. The "Basis" column shows which one was used.'),
      tr('Cost Sheet சேமித்த உடனே அந்த Model-ன் Value தானாக Cost Sheet-க்கு மாறும்.', 'As soon as a Cost Sheet is saved, that model\'s value automatically switches to the Cost Sheet.'),
      tr('Cost Sheet-ம் Selling Price-ம் இல்லாத Model வரி "⚠️" என்று காட்டும்; அது மொத்தத்தில் சேராது. Dashboard-லும் எச்சரிக்கை வரும்.', 'A model row with neither Cost Sheet nor Selling Price shows "⚠️"; it is not included in the total. A warning also appears on the Dashboard.')
    ],
    tips: [tr('Ready Goods MRP Value, Cutting-ல் போட்ட MRP-லிருந்து வரும்.', 'Ready Goods MRP value comes from the MRP entered in Cutting.'), tr('Cost Sheet Model பெயரில் சேமிக்கப்படுகிறது (Size வாரி மாறுபாடு இல்லை).', 'The Cost Sheet is saved by model name (no size-wise variation).')]
  },
  {
    key: 'all', icon: '📊', title: 'Production Stage Report',
    steps: [
      tr('Production WIP → கீழே "Stage Report": தேர்வு செய்த Stage-ல் Model / Design / Colour வாரி Size-wise எண்ணிக்கை மற்றும் மொத்தம்.', 'Production WIP → "Stage Report" below: Model / Design / Colour-wise size-wise quantities and total for the selected stage.'),
      tr('அதன் கீழ் எல்லா Stage-ன் Batch, Pcs, பழைய Batch நாள் ஒரே அட்டவணையில்.', 'Below it, the batch, pcs and oldest-batch days of all stages in one table.'),
      tr('Opening Stock "… - XXL SIZE" என்றிருந்தால் அது Design அல்ல, Size ஆகக் கருதப்படும்.', 'If an opening stock is "… - XXL SIZE", it is treated as a size, not a design.'),
      tr('Print / PDF / WhatsApp / Excel பொத்தான்கள் மூலம் அறிக்கையை பகிரலாம்.', 'You can share the report with the Print / PDF / WhatsApp / Excel buttons.')
    ]
  },
  {
    key: 'all', icon: '🆕', title: tr('புதிய வசதிகள் (Opening Stock, Tailor, Catalog)', 'New features (Opening Stock, Tailor, Catalog)'),
    steps: [
      tr('Quick Opening: Stage-ல் QC Check, Packing சேர்ந்துள்ளது; Fabric / End Bit / Damage தவிர மற்றவற்றுக்கு Size Column உண்டு — "+ அடுத்த Size" மூலம் ஒவ்வொரு Size-க்கும் தனி வரி.', 'Quick Opening: QC Check and Packing are added to the stage; every column except Fabric / End Bit / Damage has a Size column — a separate row for each size via "+ Next size".'),
      tr('Model தேர்வு செய்தால் அந்த Model-ன் Design மட்டுமே பட்டியலில் வரும்; முன்பு போட்ட பெயர்கள் தானாக பட்டியலில் வரும் (மீண்டும் Type செய்ய வேண்டாம்).', 'When a model is chosen only that model\'s designs appear in the list; previously entered names come into the list automatically (no need to type again).'),
      tr('Production WIP: Local Name-க்கு ✏️ பொத்தான் பயன்படுத்தவும் (Model Name மாறாது). Size ஒவ்வொன்றும் தனி வரி.', 'Production WIP: use the ✏️ button for the Local Name (the model name does not change). Each size is a separate row.'),
      tr('Tailor Ledger: Date, Size, Total; 1st Work / 2nd Work தனி Rate; Salary tab (Tailor + Start/End Date, Received மட்டும், Advance/Deduction); Batch tab (Batch வாரி கூலி).', 'Tailor Ledger: Date, Size, Total; separate rates for 1st Work / 2nd Work; Salary tab (Tailor + Start/End Date, Received only, Advance/Deduction); Batch tab (batch-wise wages).'),
      tr('Catalog: Grid / Slide / List பார்வை; Size வாரி Rate / MRP; Staff-க்கு Godown / Showroom / Local Name வாரி Size Stock; Customer-க்கு Stock Qty தெரியாது (In Stock / Out மட்டும்).', 'Catalog: Grid / Slide / List views; size-wise Rate / MRP; for staff, size stock by Godown / Showroom / Local Name; customers do not see stock quantities (only In Stock / Out).'),
      tr('Catalog Photo / Colour படத்தை தொட்டால் Zoom (+ / − / ◀ ▶). Staff-க்கு "🖼️ Photo Edit / Delete" பொத்தான் உண்டு.', 'Touch a Catalog photo / colour picture to zoom (+ / − / ◀ ▶). Staff get a "🖼️ Photo Edit / Delete" button.'),
      tr('Size முடியப்போகும் Design: Godown-ல் ஒரு Size 2 Pcs-க்கும் குறைவு என்றால் Dashboard / எச்சரிக்கையில் வரும்.', 'Designs running out of a size: if a size in Godown is below 2 Pcs it appears in the Dashboard / alerts.'),
      tr('Catalog-ல் 🏷️ பொத்தான்: ஒவ்வொரு Size-க்கும் Barcode Label (Model-Design-Size). "Label/Size" கட்டத்தில் எத்தனை Copy என்று போடலாம்.', '🏷️ button in the Catalog: a barcode label for each size (Model-Design-Size). In the "Label/Size" box you can enter how many copies.'),
      tr('Local Name-ஆல் தேடலாம்: Production WIP, Ready Stock, Catalog (Staff).', 'You can search by Local Name in: Production WIP, Ready Stock, Catalog (staff).'),
      tr('Ready Stock (Godown): ஒவ்வொரு Size-க்கும் தனி வரி — Photo, Batch, Local Name, Design, Model, Material, Fit, Size, Colour, Price, MRP, Qty எல்லாம் நிரம்பி வரும். ✏️ Edit-ல் எல்லா விவரமும் (Local Name, Material, Fit, Size வாரி Qty / Rate / MRP, Photo) மாற்றலாம்; 🗑️ Delete அந்த Size-ஐ மட்டும் நீக்கும் (ஒரு Size மட்டும் நீக்க Admin வேண்டும்).', 'Ready Stock (Godown): a separate row for each size — Photo, Batch, Local Name, Design, Model, Material, Fit, Size, Colour, Price, MRP, Qty are all filled in. In ✏️ Edit you can change everything (Local Name, Material, Fit, size-wise Qty / Rate / MRP, Photo); 🗑️ Delete removes only that size (deleting a single size needs Admin).'),
      tr('Quick Opening: Selling Price அருகில் MRP உண்டு; "+ அடுத்த Size" அழுத்தினால் Rate/MRP தானே வரும். Size வாரி Rate/MRP Catalog அட்டவணையில் தெரியும்.', 'Quick Opening: MRP is next to Selling Price; pressing "+ Next size" brings Rate/MRP automatically. Size-wise Rate/MRP shows in the Catalog table.'),
      tr('Quick Opening Save செய்யும் முன் ஏற்கனவே அதே Model / Design / Colour Opening இருந்தால் எச்சரிக்கை வரும்.', 'Before Quick Opening Save, a warning appears if the same Model / Design / Colour opening already exists.')
    ]
  },
  {
    key: 'trading', icon: '🏬', title: 'Showroom Stock (Busy + ERP) & Net Position',
    steps: [
      tr('Showroom Stock-ஐ Quick Opening-ல் உள்ளிட வேண்டாம். Busy-ல் இறக்கிய "BCN wise Stock Status" file-ஐ (Excel அல்லது CSV) மாற்றாமல் "Busy Stock Upload" menu-வில் போடுங்கள். தினமும் இது மட்டும் போதும்; கடைசியாக ஏற்றிய file-ன் Stock தான் இறுதி Stock (Sales Upload தேவையில்லை, எதுவும் கழியாது).', 'Do not enter Showroom stock in Quick Opening. Put the "BCN wise Stock Status" file (Excel or CSV) exported from Busy, unchanged, into the "Busy Stock Upload" menu. Only this is needed daily; the stock of the last uploaded file is the final stock (no Sales Upload needed, nothing is deducted).'),
      tr('File-ன் மேலே கடை / தேதி இல்லாவிட்டால் (வெட்டிய file) கடை பெயரையும் தேதியையும் நீங்களே உள்ளிடலாம். 100-க்கு மேல் Qty, மைனஸ் Qty, MRP / Price இல்லாத வரிகள் மஞ்சள் எச்சரிக்கையாகக் காட்டப்படும்; எதுவும் மாற்றப்படாது.', 'If the shop / date is missing at the top of the file (a trimmed file) you can enter the shop name and date yourself. Rows with Qty above 100, negative Qty, or no MRP / Price are shown as yellow warnings; nothing is changed.'),
      tr('"Busy Stock Upload" பக்கத்தில் "🏬 Showroom Stock (Busy + ERP)" tab: கடை வாரி Busy Pcs + Cost, ERP Pcs + Cost, மொத்தம், MRP மதிப்பு. ERP Transfer, Busy "As On" தேதிக்குப் பிறகு மட்டும் சேரும். முதலில் "Busy கடை ↔ ERP Showroom" இணைப்பைச் சரிபார்க்கவும்.', 'In the "Busy Stock Upload" page, the "🏬 Showroom Stock (Busy + ERP)" tab: shop-wise Busy Pcs + Cost, ERP Pcs + Cost, total, MRP value. ERP Transfers are added only after the Busy "As On" date. First verify the "Busy shop ↔ ERP Showroom" link.'),
      tr('Busy Cost = Sales Price −20%; Sales Price இல்லையெனில் MRP × 50%. "அடிப்படை" column-ல் தெரியும்.', 'Busy Cost = Sales Price −20%; if there is no Sales Price, MRP × 50%. Shown in the "Basis" column.'),
      tr('Busy-ல் இன்னும் ஏறாத பழைய Transfer இருந்தால் கடை விவரத்தின் கீழ் "Busy-ல் இல்லை → கூட்டவும்" என்று குறிக்கவும்.', 'If there is an old Transfer not yet in Busy, mark "Not in Busy → add" under the shop details.'),
      tr('Showroom Entry / Edit / Delete: "Busy Stock Upload" பக்கத்தின் "🏬 Showroom Stock" tab-ல் மட்டுமே ("Ready Stock" பக்கத்தில் Godown Ready Stock மட்டும்). கடையின் "➕ Entry" மூலம் புதிய வரி சேர்க்கலாம்; ஒவ்வொரு வரியிலும் ✏️ திருத்து / 🗑️ நீக்கு / ↩ மீட்டெடு. Busy file மாறாது; திருத்தங்கள் தனியாகச் சேமிக்கப்படும். புதிய Busy Upload-க்குப் பிறகும் Item / Design / MRP / Price திருத்தங்களும் நீக்கங்களும் தொடரும்; Qty திருத்தம் அந்த Upload-க்கு மட்டுமே (புதிய Upload-ன் Qty எடுக்கப்படும்). Office / Salesman மாற்றங்கள் Admin ஒப்புதலுக்குப் போகும்.', 'Showroom Entry / Edit / Delete: only in the "🏬 Showroom Stock" tab of the "Busy Stock Upload" page (the "Ready Stock" page has Godown Ready Stock only). With the shop\'s "➕ Entry" you can add a new row; on every row ✏️ Edit / 🗑️ Delete / ↩ Restore. The Busy file does not change; edits are saved separately. After a new Busy Upload the Item / Design / MRP / Price edits and deletions continue; a Qty edit applies only to that upload (the new upload\'s Qty is taken). Office / Salesman changes go for Admin approval.'),
      tr('கை Entry தேதி Busy "As On" தேதிக்குப் பிறகு இருந்தால் மட்டுமே கூட்டப்படும் (Busy-ல் ஏற்கனவே இருக்கலாம் என்பதால்); Busy-ல் இல்லை என்றால் குறியிடவும். Reports, Dashboard, Net Position எல்லாவற்றிலும் இதே எண் வரும். "Item வாரி / Size வாரி / கவனிக்க" tab-கள் Report-க்கு.', 'A manual entry is added only if its date is after the Busy "As On" date (since it may already be in Busy); if it is not in Busy, mark it. The same number appears in Reports, Dashboard and Net Position. The "Item-wise / Size-wise / Notes" tabs are for the report.'),
      tr('Ready Stock → "⬇️ Busy Format Excel": ERP Godown Stock-ஐ Busy Report வரிசையில் Download செய்யலாம் (BCN காலி).', 'Ready Stock → "⬇️ Busy Format Excel": you can download ERP Godown stock in the Busy report order (BCN blank).'),
      tr('💰 Net Position (Admin மட்டும்): Stock மதிப்பு தானாக; S.D, S.C, Fixed Assets, Loans, Bank, Cash, மற்ற சொத்து / கடன்களை உள்ளிட்டால் Net Worth உடனே தெரியும். "Save" செய்யாமல் மாற்றி முயற்சிக்கலாம்; தேதிக்கு Snapshot சேமித்தால் மாற்றத்தை ஒப்பிடலாம்.', '💰 Net Position (Admin only): stock value is automatic; enter S.D, S.C, fixed assets, loans, bank, cash and other assets / liabilities and Net Worth shows immediately. You can try changes without pressing "Save"; saving a snapshot for a date lets you compare the change.')
    ]
  },
  {
    key: 'all', icon: '⚠️', title: tr('பொதுவான தவறுகள் (தவிர்க்க)', 'Common mistakes (avoid)'),
    steps: [
      tr('ஒரே Stock-ஐ இரண்டு முறை பதிவு செய்வது (குறிப்பாக Opening Stock).', 'Recording the same stock twice (especially Opening Stock).'),
      tr('Showroom விற்பனையை Sale என்று பதிவு செய்யாமல் விடுவது.', 'Leaving a showroom sale unrecorded as "Sale".'),
      tr('Design / Color-ஐப் பட்டியலில் தேடாமல் புதிதாகத் தட்டச்சு செய்வது (பெயர் வேறுபடும்).', 'Typing a new design / color instead of searching the list (the name will differ).'),
      tr('Save அழுத்திய பிறகு பச்சைச் செய்தி வரும் வரை பக்கத்தை மூடுவது.', 'Closing the page before the green message appears after pressing Save.'),
      tr('எண் தவறாகப் போட்டுவிட்டால் எச்சரிக்கை வரும்; கவனமாகப் படித்துவிட்டுத் தொடருங்கள்.', 'If you enter a wrong number a warning appears; read it carefully before continuing.')
    ]
  }
];

export default function HelpModule({ allowed }: { allowed: string[] }) {
  const [open, setOpen] = useState<number | null>(0);
  const visible = SECTIONS.filter(s => s.key === 'all' || allowed.includes(s.key));

  const printGuide = () => {
    const esc = (t: string) => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
    const body = visible.map(s => `<h3>${s.icon} ${esc(s.title)}</h3><ol>${s.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>${s.tips ? `<ul>${s.tips.map(x => `<li><i>${esc(x)}</i></li>`).join('')}</ul>` : ''}`).join('');
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`<html><head><meta charset="utf-8"><title>Pommys ERP – ${tr('பயன்பாட்டு வழிகாட்டி','User guide')}</title><style>body{font-family:sans-serif;margin:20px;line-height:1.55} h2{margin:0 0 8px} h3{margin:18px 0 4px;border-bottom:1px solid #ccc;padding-bottom:3px;page-break-after:avoid} li{margin:3px 0}</style></head><body><h2>Pommys Garment ERP – ${tr('பயன்பாட்டு வழிகாட்டி','User guide')}</h2>${body}<script>window.onload=function(){setTimeout(function(){window.print()},500)}<\/script></body></html>`);
    w.document.close();
  };

  return (
    <div style={styles.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <div>
          <h4 style={{ margin: 0, color: '#0f172a' }}>{tr(`📖 பயன்பாட்டு வழிகாட்டி (படிப்படியாக)`, `📖 Usage guide (step by step)`)}</h4>
          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>{tr(`தலைப்பை அழுத்தினால் படிகள் திறக்கும். உங்களுக்கு அனுமதி உள்ள பகுதிகள் மட்டும் தெரியும்.`, `Press a heading to open its steps. Only the sections you have permission for are shown.`)}</div>
        </div>
        <button type="button" onClick={printGuide} style={styles.secondaryBtn}>{tr(`🖨️ பிரிண்ட் / PDF`, `🖨️ Print / PDF`)}</button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {visible.map((s, i) => (
          <div key={i} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', background: open === i ? '#f8fafc' : 'white' }}>
            <div onClick={() => setOpen(open === i ? null : i)} style={{ padding: '12px 14px', cursor: 'pointer', fontWeight: 'bold', color: '#0f172a', display: 'flex', justifyContent: 'space-between' }}>
              <span>{s.icon} {s.title}</span><span style={{ color: '#64748b' }}>{open === i ? '▲' : '▼'}</span>
            </div>
            {open === i && (
              <div style={{ padding: '0 14px 14px 14px' }}>
                <ol style={{ margin: '0 0 0 18px', padding: 0, lineHeight: 1.7, fontSize: '14px', color: '#1e293b' }}>
                  {s.steps.map((x, j) => <li key={j}>{x}</li>)}
                </ol>
                {s.tips && (
                  <div style={{ marginTop: '10px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '6px', padding: '8px 10px', fontSize: '13px', color: '#92400e' }}>
                    {s.tips.map((x, j) => <div key={j}>💡 {x}</div>)}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
