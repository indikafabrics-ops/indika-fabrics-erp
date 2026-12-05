import { useState } from 'react';
import type { MenuKey } from '../lib/constants';
import { styles } from '../components/ui';
import { tr } from '../lib/i18n';

interface Section { key: MenuKey | 'all'; icon: string; title: string; steps: string[]; tips?: string[] }

const SECTIONS: Section[] = [
  {
    key: 'all', icon: '🧭', title: tr('முழு ஓட்டம் (முதலில் இதைப் படியுங்கள்)', 'Full flow (read this first)'),
    steps: [
      tr('துணி வாங்கினால் → "கொள்முதல் & தொடக்க ஸ்டாக்"-ல் பில் பதிவு (ஜிஆர்என்).', 'When you buy fabric → record the bill (GRN) in "Purchase & Opening Stock".'),
      tr('துணியை வெட்டினால் → "துணி இஷ்யூ & கட்டிங்"-ல் கட்டிங் பதிவு. துணி ஸ்டாக் தானாகக் குறையும்.', 'When you cut fabric → record the cutting in "Fabric Issue & Cutting". Fabric stock reduces automatically.'),
      tr('தைக்கக் கொடுத்தால் → "தையல்காரர் லெட்ஜர்"-ல் தையல்காரர் பெயர் + பேட்ச் தேர்வு.', 'When you give work to a tailor → choose the tailor name + batch in "Tailor Ledger".'),
      tr('தையல் நிலை மாறும்போது → "புரொடக்ஷன் டபிள்யூஐபி"-ல் "மாற்று ..." அழுத்தவும். கடைசி நிலை முடிந்தால் ஆடை கோடவுன் ரெடி ஸ்டாக்-க்குப் போகும்.', 'When the stitching stage changes → press "Move to ..." in "Production WIP". When the last stage is done, the garments go to Godown Ready Stock.'),
      tr('கடைக்கு அனுப்பினால் → "ரெடி ஸ்டாக்"-ல் டிரான்ஸ்ஃபர்.', 'When you send goods to a shop → Transfer in "Ready Stock".'),
      tr('கடையில் விற்றால் → அதே பக்கத்தில் விற்பனை பதிவு (அல்லது பிசி அறிக்கை-ஐ இறக்குமதி).', 'When the shop sells → record a Sale on the same page (or import the Busy report).'),
      tr('இருப்பு, விற்பனை, குறைவான டிசைன் பார்க்க → "மாஸ்டர் அறிக்கைகள்".', 'To see stock, sales and low-stock designs → "Master Reports".')
    ],
    tips: [tr('எல்லா இடத்திலும் முடிந்தவரை பட்டியலிலிருந்து தேர்வு செய்யுங்கள்; புதிய பெயர் மட்டும் "+ புதிய" அழுத்தித் தட்டச்சு செய்யுங்கள்.', 'Everywhere, pick from the list as far as possible; press "+ New" and type only for a genuinely new name.'), tr('ஒரே பெயரை வெவ்வேறு எழுத்துப்பிழையில் தட்டச்சு செய்யாதீர்கள்; அப்போது அறிக்கை-ல் தனித்தனியாகப் பிரியும்.', 'Do not type the same name with different spellings; they will split into separate lines in reports.')]
  },
  {
    key: 'all', icon: '🏷️', title: tr('ஸ்டாக் கோடவுன் பெயர்கள் & லோக்கல் பெயர் படம்', 'Stock Godown names & Local Name photo'),
    steps: [
      tr('சென்ட்ரல் கோடவுன் மூன்று பிரிவுகளாக: ஸ்டாக் கோடவுன்-1 (முன்பு மெயின்), ஸ்டாக் கோடவுன்-2 (முன்பு எக்சிஸ்டிங்), ஸ்டாக் கோடவுன்-3 (முன்பு மற்றவை); இவற்றுடன் ஆன்லைன் ஸ்டாக் தனி.', 'Central Godown has three sections: Stock Godown-1 (formerly Main), Stock Godown-2 (formerly Existing), Stock Godown-3 (formerly Others); Online Stock is separate.'),
      tr('சேல்ஸ்மேன் / வாடிக்கையாளர் ஆர்டர் படிவம்-ல் ஆன்லைன் ஸ்டாக்-உம் ஷோரூம் ஸ்டாக்-உம் தெரியாது; ஊழியர்-க்கு மட்டும் தெரியும்.', 'Salesman / Customer Order Forms do not show Online Stock or Showroom Stock; only staff can see them.'),
      tr('கேட்டலாக்-ல் ஒவ்வொரு லோக்கல் பெயர்-க்கும் தனி படம் ஏற்றலாம் (📷). லோக்கல் பெயர் படம் இல்லையென்றால் அந்த பேட்ச் / டிசைன்-ன் படம் காட்டப்படும்; "படம் இல்லாதவை மட்டும்" வடிகட்டி-ல் எவற்றுக்கு படம் வேண்டும் என்று பார்க்கலாம்.', 'In the Catalog you can upload a separate photo for each Local Name (📷). If a Local Name has no photo, that batch / design\'s photo is shown; use the "Without photo only" filter to see which ones need photos.'),
      tr('காஸ்டிங் & ரேட் ஃபிக்ஸர் → "🧮 ரேட் ஃபிக்ஸர்": ரேட் கணக்கிட்டபின் அதே பக்கத்திலேயே டிசைன் மாஸ்டர்-ல் விலை (மொத்த விற்பனை) / எம்ஆர்பி (சில்லறை) சேமிக்கலாம்; சைஸ் வாரியாகவும் சேமிக்கலாம்.', 'Costing & Rate Fixer → "🧮 Rate Fixer": after calculating the rate you can save Price (Wholesale) / MRP (Retail) in Design Master on the same page, also size-wise.')
    ]
  },
  {
    key: 'grn', icon: '📥', title: tr('கொள்முதல் ஜிஆர்என் (துணி வாங்கிய பில்)', 'Purchase GRN (fabric purchase bill)'),
    steps: [
      '"Purchase & Opening Stock" → "Purchase & GRN Entry".',
      tr('சப்ளையர்-ஐப் பட்டியலிலிருந்து தேர்வு செய்யுங்கள். ஊர், ஜிஎஸ்டி தானாக நிரம்பும். புதிய சப்ளையர் என்றால் "+ புதிய".', 'Choose the supplier from the list. Town and GST fill in automatically. For a new supplier press "+ New".'),
      tr('பில் எண், பில் தேதி போடுங்கள். பில் படம்/PDF இருந்தால் ஏற்றினால் விவரங்கள் தானாக நிரம்பும் (சரிபார்த்துக்கொள்ளுங்கள்).', 'Enter the bill number and bill date. If you upload a bill image / PDF the details fill in automatically (please verify them).'),
      tr('ஒவ்வொரு துணிக்கும் ஒரு வரி: பொருள் தேர்ந்தால் தரம், அகலம், ரேட் தானாக வரும். டிசைன், நிறம் தேர்வு செய்து மீட்டர் போடுங்கள்.', 'One line per fabric: choosing the item brings Quality, Width and Rate automatically. Choose Design and Color and enter the Meters.'),
      tr('டேமேஜ் / பற்றாக்குறை / ரிட்டர்ன் இருந்தால் மட்டும் அந்தக் கட்டத்தில் போடுங்கள்.', 'Enter Damage / Shortage / Return in that box only if there is any.'),
      tr('விலை கடந்த முறையை விட அதிகமானால் மஞ்சள் எச்சரிக்கை வரும்; சரிபார்க்கவும்.', 'If the price is higher than last time a yellow warning appears; please check.'),
      tr('கடைசியில் சேமி. அதே பில் எண் ஏற்கனவே இருந்தால் எச்சரிக்கும்.', 'Finally Save. If the same bill number already exists you are warned.')
    ],
    tips: [tr('ஒரு பில்-ல் பல துணிகள் இருந்தால் "+ வரி சேர்" அழுத்தவும்.', 'If a bill has several fabrics press "+ Add Row".')]
  },
  {
    key: 'grn', icon: '📊', title: tr('பழைய ஸ்டாக்-ஐ எக்செல்-ல் ஏற்றுதல் (ஒரே ஒரு முறை)', 'Loading old stock from Excel (only once)'),
    steps: [
      '"Purchase & Opening Stock" → "Quick Opening & Trading Stock".',
      tr('"⬇️ டெம்ப்ளேட்" அழுத்தி கோப்பை எடுங்கள்.', 'Press "⬇️ Template" to get the file.'),
      tr('எக்செல்-ல் உங்கள் பழைய ஸ்டாக்-ஐ நிரப்புங்கள். ஸ்டேஜ்: துணி, கட் பார்ட்ஸ், டபிள்யூஐபி, ரெடி கோடவுன், ரெடி ஷோரூம், டிரேடிங், எண்ட் பிட், டேமேஜ். டிசைன் எண்ணை மறக்காமல் எழுதுங்கள்.', 'Fill in your old stock in Excel. Stage: Fabric, Cutparts, WIP, Ready Godown, Ready Showroom, Trading, End Bit, Damage. Do not forget the design number.'),
      tr('"📊 எக்செல் / CSV அப்லோடு" அழுத்தி அந்தக் கோப்பை ஏற்றுங்கள். வரிகள் கீழே வரும்; சரிபார்க்கலாம்.', 'Press "📊 Excel / CSV Upload" and upload that file. The rows appear below; you can verify them.'),
      tr('படம் சேர்க்க: படங்களை டிசைன் எண் பெயரில் சேமித்து (D-101.jpg) "📷 பல படம் ஒரே நேரத்தில்" அழுத்தி எல்லாவற்றையும் ஒரே முறை தேர்ந்தெடுக்கவும்.', 'To add photos: save the images named by design number (D-101.jpg), press "📷 Many photos at once" and select them all together.'),
      tr('எல்லாம் சரியாக இருந்தால் "அனைத்தையும் சேமி".', 'If everything is correct press "Save All".')
    ],
    tips: [tr('பழைய ஸ்டாக்-ஐ ஒரே ஒரு முறை மட்டும் ஏற்றுங்கள்; மீண்டும் ஏற்றினால் இரட்டிப்பாகும்.', 'Load the old stock only once; loading it again will double it.'), tr('முதலில் 5 வரிகளுடன் சோதித்துப் பாருங்கள்.', 'Test first with 5 rows.')]
  },
  {
    key: 'cutting', icon: '✂️', title: tr('கட்டிங் பதிவு', 'Cutting entry'),
    steps: [
      tr('"துணி இஷ்யூ & கட்டிங்" திறக்கவும். பேட்ச் எண் தானாக வரும்.', 'Open "Fabric Issue & Cutting". The batch number comes automatically.'),
      tr('எந்தத் துணியை வெட்டினீர்கள் என்று பட்டியலிலிருந்து தேர்வு செய்து, எத்தனை மீட்டர் எடுத்தீர்கள் என்று போடுங்கள் ("அனைத்தும்" அழுத்தினால் முழுத் துணி).', 'Choose from the list which fabric you cut and enter how many meters you took (press "All" for the whole fabric).'),
      tr('மாடல் தேர்வு செய்யுங்கள். முந்தைய கட்டிங்-படி எத்தனை பீஸ் வரும் என்ற கணிப்பு நீல நிறத்தில் வரும்.', 'Choose the model. An estimate of how many pieces to expect, based on earlier cuttings, appears in blue.'),
      tr('மாடல் படம் சேர்க்கலாம் (விருப்பம்). ஒவ்வொரு நிறம்-க்கும் தனிப் படம், "நிறங்களின் எண்ணிக்கை" எண்ணிக்கையும் விருப்பம்.', 'You can add a model photo (optional). A separate picture for each color, and the "No. of Colours" count, are optional.'),
      tr('சைஸ் தேர்ந்து பீஸ் போடுங்கள் (பல சைஸ் இருந்தால் வரிகளைச் சேர்க்கவும்).', 'Choose the size and enter the pieces (add rows if there are several sizes).'),
      tr('மீதித் துணி (எண்ட் பிட்) தானாகப் பரிந்துரைக்கப்படும்; சரியா என்று பார்த்து பேட்ச் சேமி.', 'The leftover fabric (End Bit) is suggested automatically; check it and Save Batch.')
    ],
    tips: [tr('கணிப்பை விட 30%க்கு மேல் பீஸ் போட்டால் "சரியா?" என்று கேட்கும்; எண்ணைச் சரிபாருங்கள்.', 'If you enter more than 30% above the estimate it asks "Are you sure?"; check the number.'), tr('இருப்பை விட அதிகத் துணி எடுக்க முடியாது.', 'You cannot take more fabric than the stock.')]
  },
  {
    key: 'production', icon: '🏭', title: tr('புரொடக்ஷன் டபிள்யூஐபி (தையல் நிலைகள்)', 'Production WIP (stitching stages)'),
    steps: [
      tr('"புரொடக்ஷன் டபிள்யூஐபி" திறந்தால் ஒவ்வொரு நிலையிலும் (கட்டிங், தையல், க்யூசி, பேக்கிங்) உள்ள பேட்ச்-கள் தெரியும்.', 'Opening "Production WIP" shows the batches in each stage (Cutting, Stitching, QC, Packing).'),
      tr('அடுத்த நிலைக்கு நகர்த்த: எத்தனை பீஸ் என்று போட்டு "மாற்று ..." அழுத்தவும். பாதி மட்டும் நகர்த்தலாம்; மீதி அதே நிலையில் இருக்கும்.', 'To move to the next stage: enter how many pieces and press "Move to ...". You can move only part; the rest stays in the same stage.'),
      tr('சேதமான துண்டுகள் இருந்தால் டேமேஜ் என்று பதியுங்கள்.', 'If any pieces are damaged, record them as Damage.'),
      tr('பேக்கிங் முடிந்து "ரெடி ஸ்டாக்"-க்கு நகர்த்தினால் ஆடை கோடவுன் ரெடி ஸ்டாக்-ல் சேரும்.', 'When packing is done and you move to "Ready Stock", the garments are added to Godown Ready Stock.')
    ]
  },
  {
    key: 'tailor', icon: '🧵', title: tr('தையல்காரர் லெட்ஜர் (தையல்காரர் கணக்கு)', 'Tailor Ledger (tailor account)'),
    steps: [
      tr('"தையல்காரர் லெட்ஜர் & ஜாப்வொர்க்" திறக்கவும்.', 'Open "Tailor Ledger & Jobwork".'),
      tr('தையல்காரரைப் பட்டியலிலிருந்து தேர்ந்து, பேட்ச்-ஐத் தேர்வு செய்யுங்கள். ரேட் தானாக வரும்.', 'Choose the tailor from the list and then choose the batch. The rate comes automatically.'),
      tr('எத்தனை பீஸ் கொடுத்தீர்கள் என்று போட்டு சேமி (நிலை: இஷ்யூ ஆனது).', 'Enter how many pieces you gave and Save (status: Issued).'),
      tr('தைத்துத் திரும்ப வந்ததும் அந்த வரியில் "பெற்றது" என்று மாற்றுங்கள். தவறாக மாற்றினால் செயல்தவிர் உண்டு.', 'When the stitched pieces come back, change that row to "Received". There is an Undo if you change it by mistake.'),
      tr('புரொடக்ஷன் யூனிட் / இடம்: "🏭 புரொடக்ஷன் யூனிட்கள்" பொத்தானில் யூனிட்-க்குப் பெயர் + இடம் வைக்கலாம், பெயர் மாற்றலாம். இஷ்யூ செய்யும்போது யூனிட் தேர்ந்தெடுக்கவும்.', 'Production unit / place: with the "🏭 Production Units" button you can give a unit a name + place, and rename it. Choose the unit when issuing.'),
      tr('சைஸ் தெரிந்தால் சைஸ் வாரி பீஸ் போடவும் (S–5XL, ஃப்ரீ); தெரியாவிட்டால் மொத்த பீஸ் மட்டும்.', 'If the size is known enter pieces size-wise (S–5XL, Free); otherwise only the total pieces.'),
      tr('லெட்ஜர் மேலே மொத்த தையல்காரர் / பீஸ் / நிலுவை / பெற்றது எண்கள்; தையல்காரர், யூனிட், முதல்–வரை தேதி, நிலை வாரி வடிகட்டி செய்யலாம்; சைஸ் வாரி மொத்தமும் தெரியும்.', 'At the top of the ledger are the totals for Tailor / Pcs / Pending / Received; you can filter by Tailor, Unit, From–To date and Status; size-wise totals are shown too.'),
      tr('"📊 மொத்த அறிக்கை" டேப்: தையல்காரர் வாரி, யூனிட் வாரி, தேதி வாரி, தையல்காரர் × தேதி அறிக்கை (முதல்–வரை). சம்பளம் டேப்: பெற்றது ஆனவை, தையல்காரர் தேர்ந்தால் முன்பணம் கழிக்கலாம்.', '"📊 Total Report" tab: Tailor-wise, Unit-wise, Date-wise, Tailor × Date report (From–To). Salary tab: received items; if you select a tailor you can deduct advance.'),
      tr('எல்லாத் தேதிகளும் dd-mm-yyyy வடிவில் காட்டப்படும் (பிரிண்ட் / வாட்ஸ்அப் / எக்செல்-லும்).', 'All dates are shown in dd-mm-yyyy format (in Print / WhatsApp / Excel too).')
    ]
  },
  {
    key: 'storeroom', icon: '🏪', title: tr('ஸ்டோர் ரூம் & டிரிம்ஸ்', 'Store Room & Trims'),
    steps: [
      tr('"ஸ்டோர் ரூம் & டிரிம்ஸ்" திறக்கவும்.', 'Open "Store Room & Trims".'),
      tr('டிரிம் (பட்டன், ஜிப், லேஸ்...) வந்தால் IN, எடுத்தால் OUT என்று பொருள்-ஐத் தேர்ந்து எண்ணிக்கை போடுங்கள்.', 'When Trim (buttons, zips, laces...) comes in choose IN, when taken choose OUT — select the item and enter the quantity.'),
      tr('குறைந்தபட்ச அளவு (குறைந்தபட்ச அளவு) வைத்தால், குறையும்போது டாஷ்போர்டு-ல் எச்சரிக்கை வரும்.', 'If you set a minimum level, a warning appears on the Dashboard when stock falls below it.')
    ]
  },
  {
    key: 'readystock', icon: '👕', title: tr('ரெடி ஸ்டாக், ஷோரூம், விற்பனை', 'Ready Stock, Showroom, Sales'),
    steps: [
      tr('முதல் முறை: "ஷோரூம் சேர்" மூலம் கடைகளைச் சேர்க்கவும்.', 'First time: add the shops with "Add Showroom".'),
      tr('கோடவுன்-லிருந்து கடைக்கு அனுப்ப: டிரான்ஸ்ஃபர் பகுதியில் பேட்ச், ஷோரூம், பீஸ் தேர்வு செய்து சேமி.', 'To send from Godown to a shop: in the Transfer section choose Batch, Showroom and Pieces and Save.'),
      tr('கடையில் விற்றது / திரும்பியது / சேதம்: "ஷோரூம் விற்பனை / ரிட்டர்ன் / டேமேஜ்" பகுதியில் ஷோரூம் + பொருள் தேர்ந்து வகை (விற்றது / ரிட்டர்ன் / டேமேஜ்), பீஸ் போடுங்கள்.', 'For sold / returned / damaged at the shop: in "Showroom Sale / Return / Damage" choose Showroom + Item, then the Type (Sold / Return / Damage) and enter pieces.'),
      tr('பிசி-ல் விற்பனை பதிந்திருந்தால்: "📥 பிசி விற்பனை இறக்குமதி" திறந்து பிசி அறிக்கை-ஐ (எக்செல்/CSV) ஏற்றுங்கள் → "முன்னோட்டம் காட்டு" → ✅ வரிகளை இறக்குமதி செய்.', 'If sales are recorded in Busy: open "📥 Busy Sales Import" and upload the Busy report (Excel/CSV) → "Show preview" → ✅ Import the lines.'),
      tr('படம் சேர்க்க: வரிசையில் 📷 படம், அல்லது மேலே "📷 பல படம் ஒரே நேரத்தில்" (கோப்பு பெயர் = டிசைன் எண்).', 'To add photos: 📷 Photo on the row, or "📷 Many photos at once" at the top (file name = design number).')
    ],
    tips: [tr('விற்பனையை "விற்பனை" என்று பதிவு செய்தால்தான் அறிக்கைகள்-ல் விற்பனை, ஸ்டாக் குறைவு கணக்குகள் சரியாக வரும்.', 'Sales and low-stock figures in Reports are correct only when sales are recorded as "Sale".'), tr('பிசி இறக்குமதி-ல் அதே கோப்பை மீண்டும் ஏற்றினாலும் இரட்டிப்பாகாது.', 'Uploading the same file again in Busy Import will not double it.')]
  },
  {
    key: 'catalog', icon: '📒', title: tr('கேட்டலாக் (சேல்ஸ்மேன் மாதிரி அட்டை)', 'Catalog (salesman sample card)'),
    steps: [
      tr('"சேல்ஸ்மேன் & வாடிக்கையாளர் கேட்டலாக்" → "👕 ஆடைகள்": டிசைன் வாரியாகப் படத்துடன் அட்டை தெரியும்.', '"Salesman & Customer Catalog" → "👕 Garments": cards with pictures appear design-wise.'),
      tr('தேடல் பெட்டியில் மாடல்/டிசைன் தட்டச்சு செய்யலாம்; நிறம்-ஐப் பட்டியலிலிருந்து தேர்ந்து வடிகட்டலாம்.', 'You can type Model/Design in the search box; choose a Color from the list to filter.'),
      tr('படத்தைத் தொட்டால் பெரிதாகும். "📲 வாட்ஸ்அப்-ல் பகிர்" அழுத்தினால் டிசைன் + படம் இணைப்பு வாடிக்கையாளருக்குச் செல்லும்.', 'Touch a picture to enlarge it. Pressing "📲 Share on WhatsApp" sends the design + photo link to the customer.'),
      tr('"🖨️ பிரிண்ட் / PDF" அழுத்தினால் படங்களுடன் அச்சுத் தாள் வரும்; PDF ஆகச் சேமித்து வாட்ஸ்அப்-ல் அனுப்பலாம்.', 'Pressing "🖨️ Print / PDF" gives a printable sheet with pictures; save it as PDF and send on WhatsApp.')
    ]
  },
  {
    key: 'reports', icon: '📊', title: tr('அறிக்கைகள்', 'Reports'),
    steps: [
      tr('"மாஸ்டர் அறிக்கைகள் & ஏற்றுமதி" திறந்து மேலே உள்ள டேப்-களைத் தேர்வு செய்யுங்கள்.', 'Open "Master Reports & Export" and choose the tabs at the top.'),
      tr('ஸ்டாக் சுருக்கம்: மாடல்/டிசைன்/நிறம் வாரியாக கோடவுன், ஷோரூம் இருப்பு.', 'Stock Summary: Godown and Showroom stock by Model/Design/Color.'),
      tr('துணி கோடவுன்: துணி இருப்பும் மதிப்பும். எண்ட் பிட்ஸ் & டேமேஜ்: மீதித் துணி, சேதம்.', 'Fabric Godown: fabric stock and value. End Bits & Damage: leftover fabric and damage.'),
      tr('📈 விற்பனை & ரீ-கட்: ஷோரூம் வாரி விற்பனை, மீண்டும் கட் செய்ய வேண்டியவை, தேங்கிய ஸ்டாக், தையல்காரர் கூலி, கட்டிங் விளைச்சல்.', '📈 Sales & Re-cut: showroom-wise sales, what to cut again, stagnant stock, tailor wages, cutting yield.'),
      tr('சப்ளையர் வரலாறு: சப்ளையர் வாரி வாங்கிய விவரம். ஒவ்வொரு டேப்-லும் "எக்செல் ஏற்றுமதி (CSV)" உண்டு.', 'Supplier History: purchase details supplier-wise. Every tab has "Export Excel (CSV)".')
    ]
  },
  {
    key: 'analysis', icon: '🔎', title: tr('தேடல் & பகுப்பாய்வு, பிரிண்ட் / PDF / வாட்ஸ்அப்', 'Search & Analysis, Print / PDF / WhatsApp'),
    steps: [
      tr('டாஷ்போர்டு-ல் எந்த கார்டு-ஐயும் கிளிக் செய்தால் அதன் பின்னாலுள்ள முழு விவரம் (பேட்ச், டிசைன், நிறம், சப்ளையர்…) வரும். அங்கே தேடலாம்.', 'Click any card on the Dashboard to see the full details behind it (Batch, Design, Color, Supplier…). You can search there.'),
      tr('எல்லா அறிக்கை-லும் 🖨️ பிரிண்ட் · 📄 PDF · 📲 வாட்ஸ்அப் · 📊 எக்செல் பொத்தான்கள் உண்டு. PDF வேண்டுமானால் பிரிண்ட் சாளரத்தில் "PDF-ஆகச் சேமி" தேர்வு செய்யவும்.', 'Every report has 🖨️ Print · 📄 PDF · 📲 WhatsApp · 📊 Excel buttons. For a PDF choose "Save as PDF" in the print window.'),
      tr('கட்டிங்-ல் ஒவ்வொரு பேட்ச்-க்கும் "லோக்கல் பெயர்" (உங்கள் பெயர்) தேர்வு செய்யலாம். அது கோடவுன், கேட்டலாக், அறிக்கைகள்-ல் பேட்ச் கோடு-உடன் வரும்.', 'In Cutting you can choose a "Local Name" (your own name) for each batch. It appears with the batch code in Godown, Catalog and Reports.'),
      tr('"தேடல் & பகுப்பாய்வு": தினசரிச் சுருக்கம் (இன்று என்ன நடந்தது), தேடல் + பேட்ச் வரலாறு (வாங்கியது முதல் விற்பனை வரை), பேட்ச் லாபம், சப்ளையர் கணக்கு, எச்சரிக்கைகள், பார்கோடு லேபிள், தணிக்கைப் பதிவு (அட்மின்).', '"Search & Analysis": Daily Summary (what happened today), Search + Batch Timeline (from purchase to sale), Batch Profit, Supplier Account, alerts, barcode label, Audit Log (Admin).'),
      tr('சப்ளையர் / ஷோரூம்-க்கு மொபைல் எண் சேமித்திருந்தால் வாட்ஸ்அப் நேரடியாக அந்த எண்ணுக்குத் திறக்கும்.', 'If a mobile number is saved for the supplier / showroom, WhatsApp opens directly to that number.')
    ],
    tips: [tr('பார்கோடு லேபிள்-ஐ ஸ்கேன் செய்தால் பேட்ச் கோடு தேடல் பெட்டியில் விழும்.', 'Scanning a barcode label puts the batch code in the search box.'), tr('டாஷ்போர்டு-ல் 7 நாளுக்கு மேல் பேக்கப் எடுக்காவிட்டால் நினைவூட்டல் வரும்.', 'If no backup has been taken for over 7 days, a reminder appears on the Dashboard.')]
  },
  {
    key: 'records', icon: '✏️', title: tr('திருத்து / நீக்கு & அட்மின் ஒப்புதல்', 'Edit / Delete & Admin Approval'),
    steps: [
      tr('"திருத்து / நீக்கிய பதிவுகள்" பக்கத்தில் அட்டவணை தேர்வு செய்து, தேடி, வரியின் ✏️ திருத்து அல்லது 🗑️ நீக்கு அழுத்தவும் (ரெடி ஸ்டாக் கோடவுன் பட்டியலிலும் இதே பொத்தான்கள் உண்டு).', 'On the "Edit / Delete Records" page choose a table, search, and press ✏️ Edit or 🗑️ Delete on the row (the Ready Stock Godown list has the same buttons).'),
      tr('ஆபீஸ் / சேல்ஸ்மேன் செய்தால் மாற்றம் உடனே நடக்காது. அது அட்மின் லாகின்-இல் "ஒப்புதல்கள்" பக்கத்தில் காத்திருக்கும். "என் கோரிக்கைகள்" பட்டியலில் நிலை தெரியும்.', 'When Office / Salesman does this the change does not happen immediately. It waits on the "Approvals" page in the Admin login. The status shows in the "My requests" list.'),
      tr('அட்மின் "✅ ஒப்புதல்" அழுத்தினால் மட்டுமே திருத்து/நீக்கு நடக்கும்; "❌ நிராகரி" செய்தால் எதுவும் மாறாது. அட்மின் செய்தால் உடனே நடக்கும்.', 'Edit/Delete happens only when Admin presses "✅ Approve"; if "❌ Reject" is pressed nothing changes. When Admin does it, it happens immediately.'),
      tr('அட்மின் மெனுவில் காத்திருக்கும் கோரிக்கைகளின் எண்ணிக்கை சிவப்பு எண்ணாகத் தெரியும். ஆபீஸ் பயனருக்கு இந்த மெனு தெரிய, பாதுகாப்பு-ல் "திருத்து / நீக்கிய பதிவுகள்" உரிமை கொடுக்கவும்.', 'The number of pending requests shows as a red number in the Admin menu. For an Office user to see this menu, give the "Edit / Delete Records" right in Security.')
    ],
    tips: [tr('நிறம் பல இருந்தால் "அசார்டட்" தேர்வு செய்யலாம்; இரண்டு நிறம் என்றால் நிறம் 2-ஐயும் தேர்வு செய்யுங்கள்.', 'If there are many colours you can choose "Assorted"; for two colours choose Color 2 as well.'), tr('கட்டிங்-ல் மெட்டீரியல், ஃபிட், விலை ஒரு முறை போட்டால் கோடவுன், கேட்டலாக் வரை தானாக வரும்.', 'Once Material, Fit and Price are entered in Cutting they flow automatically to Godown and Catalog.')]
  },
  {
    key: 'all', icon: '📏', title: tr('சைஸ் வாரியாக எண்ணிக்கை, ரேட் / எம்ஆர்பி, படங்கள், நிறச் சதுரங்கள்', 'Size-wise Qty, Rate / MRP, Photos, Colour Squares'),
    steps: [
      tr('புரொடக்ஷன் டபிள்யூஐபி-ல் மேலே கட்டிங் / தையல் / க்யூசி செக் / பேக்கிங் டேப்-கள் உண்டு; ஒவ்வொரு டேப்-லும் அந்த ஸ்டேஜ்-ன் ஸ்டாக் மட்டும் தெரியும்.', 'Production WIP has Cutting / Stitching / QC Check / Packing tabs at the top; each tab shows only the stock of that stage.'),
      tr('நகர்த்தும்போது ஒவ்வொரு சைஸ்-க்கும் தனிக் கட்டம் வரும் (எ.கா. M 5, L 2). எதுவும் உள்ளிடாவிட்டால் மீதமுள்ள முழு எண்ணிக்கை நகரும்; டேமேஜ்-ம் சைஸ் வாரியாக உள்ளிடலாம்.', 'When moving, a separate box appears for each size (e.g. M 5, L 2). If nothing is entered the whole remaining quantity moves; Damage can also be entered size-wise.'),
      tr('கோடவுன் → ஷோரூம் டிரான்ஸ்ஃபர்-லும் சைஸ் வாரியாக எத்தனை வேண்டுமானாலும் தேர்வு செய்யலாம். ஷோரூம் விற்பனை / ரிட்டர்ன் / டேமேஜ்-லும் சைஸ் வாரியாக எண்ணிக்கை; ரேட் & எம்ஆர்பி தானாக வரும்; விற்பனை ஸ்லிப்-ஐ பிரிண்ட் / வாட்ஸ்அப் செய்யலாம்.', 'In Godown → Showroom Transfer too you can choose any quantity size-wise. Showroom Sale / Return / Damage also takes Qty size-wise; Rate & MRP come automatically; the sales slip can be printed / sent on WhatsApp.'),
      tr('கட்டிங்-ல் ஒவ்வொரு சைஸ் வரியிலும் "சைஸ் ரேட் ₹" மற்றும் "சைஸ் எம்ஆர்பி ₹" தரலாம். காலியாக விட்டால் மேலே உள்ள பொது விற்பனை விலை / எம்ஆர்பி பயன்படும். எம்ஆர்பி தனி; விற்பனை ரேட் தனி.', 'In Cutting you can give "Size Rate ₹" and "Size MRP ₹" on every size row. If left blank, the general Selling Price / MRP above is used. MRP is separate; selling rate is separate.'),
      tr('பொருள் படம்: முதலில் 1 கட்டம்; "+ படம் சேர்" மூலம் பின், பக்கம், குளோஸ்-அப் (அதிகபட்சம் 4). நிறச் சதுரங்கள்: முதலில் 1; "+ நிறம் சேர்" (அதிகபட்சம் 50). ஒவ்வொன்றிலும் துணிப் படம் அல்லது நிறம் பெயர் (அசார்டட்-உம் உண்டு).', 'Product Photo: 1 box first; add Back, Side, Close-up with "+ Add Photo" (maximum 4). Colour Squares: 1 first; "+ Add Colour" (maximum 50). Each can have a fabric photo or a colour name (Assorted too).'),
      tr('கோடவுன் பட்டியலில் 🖼️ பொத்தானால் எந்த டிசைன்-க்கும் படம் / நிறச் சதுரங்கள் பின்னரும் சேர்க்கலாம். கேட்டலாக்-ல் படம் வரிசை, நிறச் சதுரம், எம்ஆர்பி, சைஸ் ரேட் தெரியும்.', 'With the 🖼️ button in the Godown list you can add photos / colour squares to any design later. The Catalog shows the photo order, colour squares, MRP and size rate.'),
      tr('பிசி விற்பனை இறக்குமதி-ல் "சைஸ் நெடுவரிசை" இருந்தால் சைஸ் வாரியாகவே ஸ்டாக் குறையும்.', 'If the "Size column" is present in Busy Sales Import, stock reduces size-wise.'),
      tr('எந்தப் பக்கத்திலும் உள்ளே சென்றால் மேலே "← பின்" பொத்தான் வரும்; தொலைபேசி / பிரவுசர் பின்-உம் வேலை செய்யும்.', 'On any page you go into, a "← Back" button appears at the top; the phone / browser Back also works.')
    ],
    tips: [tr('பழைய ஸ்டாக்-க்கு சைஸ் விவரம் கட்டிங்-ல் உள்ள சைஸ் விகிதத்தில் மதிப்பிடப்படும். "—" என்றால் சைஸ் தெரியாது.', 'For old stock the size details are estimated in the size ratio of Cutting. "—" means the size is unknown.')]
  },
  {
    key: 'security', icon: '🔐', title: tr('பாதுகாப்பு & அட்மின் (அட்மின் மட்டும்)', 'Security & Admin (Admin only)'),
    steps: [
      tr('புதிய பயனர்: பெயர், மொபைல், பாஸ்வேர்டு, பங்கு (அட்மின் / ஆபீஸ் / சேல்ஸ்மேன் / வாடிக்கையாளர்) தேர்ந்து சேர்க்கவும்.', 'New user: enter name, mobile, password and choose Role (Admin / Office / Salesman / Customer) and add.'),
      tr('பங்கு-க்கு ஏற்ப எந்த மெனு தெரிய வேண்டும் என்பது தானாக அமையும்.', 'Which menus are visible is set automatically according to the role.'),
      tr('பாஸ்வேர்டு மறந்தால்: அந்த நபரின் வரியில் திருத்து → புதிய பாஸ்வேர்டு போட்டுச் சேமிக்கவும். (பழைய பாஸ்வேர்டு-ஐப் பார்க்க முடியாது.)', 'If a password is forgotten: Edit that person\'s row → set a new password and save. (The old password cannot be viewed.)')
    ]
  },
  {
    key: 'yearclosing', icon: '📁', title: tr('நிதியாண்டு முடிவு & பேக்கப்', 'Year Closing & Backup'),
    steps: [
      tr('வாரம் ஒருமுறை "நிதியாண்டு முடிவு & பேக்கப்" திறந்து பேக்கப் (JSON) எடுத்துப் பாதுகாப்பான இடத்தில் வையுங்கள்.', 'Once a week open "Year Closing & Backup", take a backup (JSON) and keep it in a safe place.'),
      tr('ஆண்டு முடிவில் இதை எடுத்து வைத்துவிட்டு, புதிய ஆண்டுக்கு தொடக்க ஸ்டாக் சரிபார்க்கவும்.', 'Take this at year end and keep it, then verify the opening stock for the new year.')
    ]
  },
  {
    key: 'trading', icon: '📦', title: tr('பிசி ஸ்டாக் அப்லோடு (12 கடைகள்)', 'Busy Stock Upload (12 shops)'),
    steps: [
      tr('"📦 பிசி ஸ்டாக் அப்லோடு" → ⬆️ ஸ்டாக் அப்லோடு: பிசி-ல் இருந்து BCN வைஸ் ஸ்டாக் நிலை (xlsx அல்லது CSV) கோப்பை, ஒரே நேரத்தில் பல கடை கோப்புகளாகவும் தேர்வு செய்யலாம்.', '"📦 Busy Stock Upload" → ⬆️ Stock Upload: choose the BCN வைஸ் Stock Status (xlsx or CSV) file from Busy; files of many shops can be selected at once.'),
      tr('கடை பெயர், தேதி கோப்பின் மேல் வரிகளிலிருந்து தானாக எடுக்கப்படும். சரிபார்த்து (புதியது / மாறியது / நீக்கப்பட்டது) பின் சேமி செய்யவும்.', 'The shop name and date are taken automatically from the top rows of the file. Verify (new / changed / removed) and then Save.'),
      tr('தினமும் இந்த ஸ்டாக் அறிக்கை மட்டும் ஏற்றினால் போதும். கடைசியாக ஏற்றிய கோப்பு-ன் ஸ்டாக் தான் இறுதி ஸ்டாக்; பழையதை முழுவதும் மாற்றும் (சேராது). விற்பனை அப்லோடு தேவையில்லை.', 'Uploading only this stock report daily is enough. The stock of the last uploaded file is the final stock; it fully replaces the old one (it does not add). No Sales Upload is needed.'),
      tr('பழைய தேதி உள்ள கோப்பு ஏற்றப்படாது (இப்போதுள்ள ஸ்டாக்-ஐ விடப் பழையது என்று தடுக்கும்). மொத்தம் பொருந்தவில்லை / எதிர்கால தேதி என்றாலும் சேமி ஆகாது.', 'A file with an older date will not upload (it is blocked as older than the current stock). It will also not save if the total does not match or the date is in the future.'),
      tr('🏬 ஷோரூம் ஸ்டாக்: பிசி + இஆர்பி + கை பதிவு சேர்ந்த ஸ்டாக், பதிவு / திருத்து / நீக்கு இங்கே.', '🏬 Showroom Stock: stock combining Busy + ERP + manual entries; Entry / Edit / Delete are here.'),
      tr('📅 அப்லோடு நிலை: எந்தக் கடையின் ஸ்டாக் எவ்வளவு நாள் பழையது என்று காட்டும்.', '📅 Upload status: shows how many days old each shop\'s stock is.'),
      tr('📦 ஸ்டாக் அறிக்கை: கடை வாரி / பொருள் → சைஸ் → நிறம் வாரி ஸ்டாக், காஸ்ட், எம்ஆர்பி, மார்ஜின்.', '📦 Stock Report: shop-wise / Item → Size → Colour-wise stock, cost, MRP, margin.')
    ],
    tips: [tr('காஸ்ட் = விற்பனை விலை −20%; விற்பனை விலை இல்லையெனில் எம்ஆர்பி × 50%.', 'Cost = Sales Price −20%; if there is no Sales Price, MRP × 50%.')]
  },
  {
    key: 'costing', icon: '📋', title: tr('காஸ்ட் ஷீட் & ஸ்டாக் மதிப்பு (துணி → ரெடி பொருட்கள்)', 'Cost Sheet & Stock Value (Cloth → Ready Goods)'),
    steps: [
      tr('"காஸ்டிங் & ரேட் ஃபிக்ஸர்" → 📋 காஸ்ட் ஷீட்: மாடல் தேர்வு செய்து பயன்பாடு (மீட்டர்/பீஸ்) மற்றும் துணி ரேட் போடவும்.', '"Costing & Rate Fixer" → 📋 Cost Sheet: choose the model and enter consumption (Meter/Pc) and cloth rate.'),
      tr('கட் டு பேக் வரிசையில் (கட்டிங், அசார்ட்டிங், தையல், ஓவர்லாக், லேபிள், பட்டன், டேக், பேக்கிங், சரக்குக் கூலி…) ஒவ்வொன்றுக்கும் ₹/பீஸ் போடவும். ஒவ்வொரு வரியும் எந்த ஸ்டேஜ்-க்கு உரியது என்பதைத் தேர்வு செய்யலாம்.', 'In the Cut to Pack sequence (Cutting, Assorting, Stitching, Overlock, Label, Button, Tag, Packing, Freight…) enter ₹/Pc for each. You can choose which stage each line belongs to.'),
      tr('துணி + கட் டு பேக் = காஸ்டிங். சேமித்தால் மாஸ்டர் அறிக்கைகள் → 💰 ஸ்டாக் மதிப்பு மற்றும் புரொடக்ஷன் ஸ்டேஜ் அறிக்கை-ல் மதிப்பு தானாக வரும்.', 'Cloth + Cut to Pack = Costing. Once saved, the value appears automatically in Master Reports → 💰 Stock Value and the Production Stage Report.'),
      tr('மதிப்பு ஸ்டேஜ் வாரி கூடும்: துணி → வெட்டிய பாகங்கள் (துணி + கட்டிங்) → தையல் → க்யூசி → பேக்கிங் → ரெடி பொருட்கள் (ஓவர்ஹெட் சேர்த்து முழு காஸ்ட்).', 'Value builds up stage by stage: Cloth → Cut Parts (Cloth + Cutting) → Stitching → QC → Packing → Ready Goods (full cost including overhead).'),
      tr('காஸ்ட் ஷீட் இல்லாத மாடல்-க்கு மதிப்பு இப்படி வரும்: (1) புரொடக்ஷன் ஸ்டேஜ்-ல் உள்ள பேட்ச் → கட்டிங்-ல் எடுத்த துணியின் தொகை (மீட்டர் × ரேட்); (2) தொடக்க ஸ்டாக் (batch OPN-…) மட்டும் → விற்பனை விலை − 20%. புதிய பொருள்-க்கு காஸ்ட் ஷீட் போட்டால் போதும். "அடிப்படை" நெடுவரிசை-ல் எது பயன்பட்டது என்று தெரியும்.', 'For a model without a Cost Sheet the value comes like this: (1) a batch in a Production stage → the value of fabric taken in Cutting (Meter × Rate); (2) only Opening Stock (batch OPN-…) → Selling Price − 20%. For a new item it is enough to add a Cost Sheet. The "Basis" column shows which one was used.'),
      tr('காஸ்ட் ஷீட் சேமித்த உடனே அந்த மாடல்-ன் மதிப்பு தானாக காஸ்ட் ஷீட்-க்கு மாறும்.', 'As soon as a Cost Sheet is saved, that model\'s value automatically switches to the Cost Sheet.'),
      tr('காஸ்ட் ஷீட்-ம் விற்பனை விலை-ம் இல்லாத மாடல் வரி "⚠️" என்று காட்டும்; அது மொத்தத்தில் சேராது. டாஷ்போர்டு-லும் எச்சரிக்கை வரும்.', 'A model row with neither Cost Sheet nor Selling Price shows "⚠️"; it is not included in the total. A warning also appears on the Dashboard.')
    ],
    tips: [tr('ரெடி பொருட்கள் எம்ஆர்பி மதிப்பு, கட்டிங்-ல் போட்ட எம்ஆர்பி-லிருந்து வரும்.', 'Ready Goods MRP value comes from the MRP entered in Cutting.'), tr('காஸ்ட் ஷீட் மாடல் பெயரில் சேமிக்கப்படுகிறது (சைஸ் வாரி மாறுபாடு இல்லை).', 'The Cost Sheet is saved by model name (no size-wise variation).')]
  },
  {
    key: 'all', icon: '📊', title: tr('புரொடக்ஷன் ஸ்டேஜ் அறிக்கை', 'Production Stage Report'),
    steps: [
      tr('புரொடக்ஷன் டபிள்யூஐபி → கீழே "ஸ்டேஜ் அறிக்கை": தேர்வு செய்த ஸ்டேஜ்-ல் மாடல் / டிசைன் / நிறம் வாரி சைஸ்-wise எண்ணிக்கை மற்றும் மொத்தம்.', 'Production WIP → "Stage Report" below: Model / Design / Colour-wise size-wise quantities and total for the selected stage.'),
      tr('அதன் கீழ் எல்லா ஸ்டேஜ்-ன் பேட்ச், பீஸ், பழைய பேட்ச் நாள் ஒரே அட்டவணையில்.', 'Below it, the batch, pcs and oldest-batch days of all stages in one table.'),
      tr('தொடக்க ஸ்டாக் "… - XXL SIZE" என்றிருந்தால் அது டிசைன் அல்ல, சைஸ் ஆகக் கருதப்படும்.', 'If an opening stock is "… - XXL SIZE", it is treated as a size, not a design.'),
      tr('பிரிண்ட் / PDF / வாட்ஸ்அப் / எக்செல் பொத்தான்கள் மூலம் அறிக்கையை பகிரலாம்.', 'You can share the report with the Print / PDF / WhatsApp / Excel buttons.')
    ]
  },
  {
    key: 'all', icon: '🆕', title: tr('புதிய வசதிகள் (தொடக்க ஸ்டாக், தையல்காரர், கேட்டலாக்)', 'New features (Opening Stock, Tailor, Catalog)'),
    steps: [
      tr('விரைவு தொடக்கம்: ஸ்டேஜ்-ல் க்யூசி செக், பேக்கிங் சேர்ந்துள்ளது; துணி / எண்ட் பிட் / டேமேஜ் தவிர மற்றவற்றுக்கு சைஸ் நெடுவரிசை உண்டு — "+ அடுத்த சைஸ்" மூலம் ஒவ்வொரு சைஸ்-க்கும் தனி வரி.', 'Quick Opening: QC Check and Packing are added to the stage; every column except Fabric / End Bit / Damage has a Size column — a separate row for each size via "+ Next size".'),
      tr('மாடல் தேர்வு செய்தால் அந்த மாடல்-ன் டிசைன் மட்டுமே பட்டியலில் வரும்; முன்பு போட்ட பெயர்கள் தானாக பட்டியலில் வரும் (மீண்டும் வகை செய்ய வேண்டாம்).', 'When a model is chosen only that model\'s designs appear in the list; previously entered names come into the list automatically (no need to type again).'),
      tr('புரொடக்ஷன் டபிள்யூஐபி: லோக்கல் பெயர்-க்கு ✏️ பொத்தான் பயன்படுத்தவும் (மாடல் பெயர் மாறாது). சைஸ் ஒவ்வொன்றும் தனி வரி.', 'Production WIP: use the ✏️ button for the Local Name (the model name does not change). Each size is a separate row.'),
      tr('தையல்காரர் லெட்ஜர்: தேதி, சைஸ், மொத்தம்; 1st Work / 2nd Work தனி ரேட்; Salary டேப் (தையல்காரர் + தொடக்கம்/முடிவுத் தேதி, பெற்றது மட்டும், முன்பணம்/பிடித்தம்); பேட்ச் டேப் (பேட்ச் வாரி கூலி).', 'Tailor Ledger: Date, Size, Total; separate rates for 1st Work / 2nd Work; Salary tab (Tailor + Start/End Date, Received only, Advance/Deduction); Batch tab (batch-wise wages).'),
      tr('கேட்டலாக்: கட்டம் / ஸ்லைடு / பட்டியல் பார்வை; சைஸ் வாரி ரேட் / எம்ஆர்பி; ஊழியர்-க்கு கோடவுன் / ஷோரூம் / லோக்கல் பெயர் வாரி சைஸ் ஸ்டாக்; வாடிக்கையாளர்-க்கு ஸ்டாக் எண்ணிக்கை தெரியாது (ஸ்டாக்கில் / Out மட்டும்).', 'Catalog: Grid / Slide / List views; size-wise Rate / MRP; for staff, size stock by Godown / Showroom / Local Name; customers do not see stock quantities (only In Stock / Out).'),
      tr('கேட்டலாக் படம் / நிறம் படத்தை தொட்டால் ஜூம் (+ / − / ◀ ▶). ஊழியர்-க்கு "🖼️ படம் திருத்து / நீக்கு" பொத்தான் உண்டு.', 'Touch a Catalog photo / colour picture to zoom (+ / − / ◀ ▶). Staff get a "🖼️ Photo Edit / Delete" button.'),
      tr('சைஸ் முடியப்போகும் டிசைன்: கோடவுன்-ல் ஒரு சைஸ் 2 பீஸ்-க்கும் குறைவு என்றால் டாஷ்போர்டு / எச்சரிக்கையில் வரும்.', 'Designs running out of a size: if a size in Godown is below 2 Pcs it appears in the Dashboard / alerts.'),
      tr('கேட்டலாக்-ல் 🏷️ பொத்தான்: ஒவ்வொரு சைஸ்-க்கும் பார்கோடு லேபிள் (மாடல்-Design-Size). "லேபிள்/சைஸ்" கட்டத்தில் எத்தனை நகல் என்று போடலாம்.', '🏷️ button in the Catalog: a barcode label for each size (Model-Design-Size). In the "Label/Size" box you can enter how many copies.'),
      tr('லோக்கல் பெயர்-ஆல் தேடலாம்: புரொடக்ஷன் டபிள்யூஐபி, ரெடி ஸ்டாக், கேட்டலாக் (ஊழியர்).', 'You can search by Local Name in: Production WIP, Ready Stock, Catalog (staff).'),
      tr('ரெடி ஸ்டாக் (கோடவுன்): ஒவ்வொரு சைஸ்-க்கும் தனி வரி — படம், பேட்ச், லோக்கல் பெயர், டிசைன், மாடல், மெட்டீரியல், ஃபிட், சைஸ், நிறம், விலை, எம்ஆர்பி, எண்ணிக்கை எல்லாம் நிரம்பி வரும். ✏️ திருத்து-ல் எல்லா விவரமும் (லோக்கல் பெயர், மெட்டீரியல், ஃபிட், சைஸ் வாரி எண்ணிக்கை / ரேட் / எம்ஆர்பி, படம்) மாற்றலாம்; 🗑️ நீக்கு அந்த சைஸ்-ஐ மட்டும் நீக்கும் (ஒரு சைஸ் மட்டும் நீக்க அட்மின் வேண்டும்).', 'Ready Stock (Godown): a separate row for each size — Photo, Batch, Local Name, Design, Model, Material, Fit, Size, Colour, Price, MRP, Qty are all filled in. In ✏️ Edit you can change everything (Local Name, Material, Fit, size-wise Qty / Rate / MRP, Photo); 🗑️ Delete removes only that size (deleting a single size needs Admin).'),
      tr('விரைவு தொடக்கம்: விற்பனை விலை அருகில் எம்ஆர்பி உண்டு; "+ அடுத்த சைஸ்" அழுத்தினால் ரேட்/எம்ஆர்பி தானே வரும். சைஸ் வாரி ரேட்/எம்ஆர்பி கேட்டலாக் அட்டவணையில் தெரியும்.', 'Quick Opening: MRP is next to Selling Price; pressing "+ Next size" brings Rate/MRP automatically. Size-wise Rate/MRP shows in the Catalog table.'),
      tr('விரைவு தொடக்கச் சேமிப்பு செய்யும் முன் ஏற்கனவே அதே மாடல் / டிசைன் / நிற ஓப்பனிங் இருந்தால் எச்சரிக்கை வரும்.', 'Before Quick Opening Save, a warning appears if the same Model / Design / Colour opening already exists.')
    ]
  },
  {
    key: 'trading', icon: '🏬', title: tr('ஷோரூம் ஸ்டாக் (பிசி + இஆர்பி) & நிகர நிலை', 'Showroom Stock (Busy + ERP) & Net Position'),
    steps: [
      tr('ஷோரூம் ஸ்டாக்-ஐ விரைவு தொடக்கம்-ல் உள்ளிட வேண்டாம். பிசி-ல் இறக்கிய "BCN wise ஸ்டாக் நிலை" கோப்பு-ஐ (எக்செல் அல்லது CSV) மாற்றாமல் "பிசி ஸ்டாக் அப்லோடு" மெனு-வில் போடுங்கள். தினமும் இது மட்டும் போதும்; கடைசியாக ஏற்றிய கோப்பு-ன் ஸ்டாக் தான் இறுதி ஸ்டாக் (விற்பனை அப்லோடு தேவையில்லை, எதுவும் கழியாது).', 'Do not enter Showroom stock in Quick Opening. Put the "BCN wise Stock Status" file (Excel or CSV) exported from Busy, unchanged, into the "Busy Stock Upload" menu. Only this is needed daily; the stock of the last uploaded file is the final stock (no Sales Upload needed, nothing is deducted).'),
      tr('கோப்பு-ன் மேலே கடை / தேதி இல்லாவிட்டால் (வெட்டிய கோப்பு) கடை பெயரையும் தேதியையும் நீங்களே உள்ளிடலாம். 100-க்கு மேல் எண்ணிக்கை, மைனஸ் எண்ணிக்கை, எம்ஆர்பி / விலை இல்லாத வரிகள் மஞ்சள் எச்சரிக்கையாகக் காட்டப்படும்; எதுவும் மாற்றப்படாது.', 'If the shop / date is missing at the top of the file (a trimmed file) you can enter the shop name and date yourself. Rows with Qty above 100, negative Qty, or no MRP / Price are shown as yellow warnings; nothing is changed.'),
      tr('"பிசி ஸ்டாக் அப்லோடு" பக்கத்தில் "🏬 ஷோரூம் ஸ்டாக் (பிசி + இஆர்பி)" டேப்: கடை வாரி பிசி பீஸ் + காஸ்ட், இஆர்பி பீஸ் + காஸ்ட், மொத்தம், எம்ஆர்பி மதிப்பு. இஆர்பி டிரான்ஸ்ஃபர், பிசி "தேதி வரை" தேதிக்குப் பிறகு மட்டும் சேரும். முதலில் "பிசி கடை ↔ இஆர்பி ஷோரூம்" இணைப்பைச் சரிபார்க்கவும்.', 'In the "Busy Stock Upload" page, the "🏬 Showroom Stock (Busy + ERP)" tab: shop-wise Busy Pcs + Cost, ERP Pcs + Cost, total, MRP value. ERP Transfers are added only after the Busy "As On" date. First verify the "Busy shop ↔ ERP Showroom" link.'),
      tr('பிசி காஸ்ட் = விற்பனை விலை −20%; விற்பனை விலை இல்லையெனில் எம்ஆர்பி × 50%. "அடிப்படை" நெடுவரிசை-ல் தெரியும்.', 'Busy Cost = Sales Price −20%; if there is no Sales Price, MRP × 50%. Shown in the "Basis" column.'),
      tr('பிசி-ல் இன்னும் ஏறாத பழைய டிரான்ஸ்ஃபர் இருந்தால் கடை விவரத்தின் கீழ் "பிசி-ல் இல்லை → கூட்டவும்" என்று குறிக்கவும்.', 'If there is an old Transfer not yet in Busy, mark "Not in Busy → add" under the shop details.'),
      tr('ஷோரூம் பதிவு / திருத்து / நீக்கு: "பிசி ஸ்டாக் அப்லோடு" பக்கத்தின் "🏬 ஷோரூம் ஸ்டாக்" டேப்-ல் மட்டுமே ("ரெடி ஸ்டாக்" பக்கத்தில் கோடவுன் ரெடி ஸ்டாக் மட்டும்). கடையின் "➕ பதிவு" மூலம் புதிய வரி சேர்க்கலாம்; ஒவ்வொரு வரியிலும் ✏️ திருத்து / 🗑️ நீக்கு / ↩ மீட்டெடு. பிசி கோப்பு மாறாது; திருத்தங்கள் தனியாகச் சேமிக்கப்படும். புதிய பிசி அப்லோடு-க்குப் பிறகும் பொருள் / டிசைன் / எம்ஆர்பி / விலை திருத்தங்களும் நீக்கங்களும் தொடரும்; எண்ணிக்கை திருத்தம் அந்த அப்லோடு-க்கு மட்டுமே (புதிய அப்லோடு-ன் எண்ணிக்கை எடுக்கப்படும்). ஆபீஸ் / சேல்ஸ்மேன் மாற்றங்கள் அட்மின் ஒப்புதலுக்குப் போகும்.', 'Showroom Entry / Edit / Delete: only in the "🏬 Showroom Stock" tab of the "Busy Stock Upload" page (the "Ready Stock" page has Godown Ready Stock only). With the shop\'s "➕ Entry" you can add a new row; on every row ✏️ Edit / 🗑️ Delete / ↩ Restore. The Busy file does not change; edits are saved separately. After a new Busy Upload the Item / Design / MRP / Price edits and deletions continue; a Qty edit applies only to that upload (the new upload\'s Qty is taken). Office / Salesman changes go for Admin approval.'),
      tr('கை பதிவு தேதி பிசி "தேதி வரை" தேதிக்குப் பிறகு இருந்தால் மட்டுமே கூட்டப்படும் (பிசி-ல் ஏற்கனவே இருக்கலாம் என்பதால்); பிசி-ல் இல்லை என்றால் குறியிடவும். அறிக்கைகள், டாஷ்போர்டு, நிகர நிலை எல்லாவற்றிலும் இதே எண் வரும். "பொருள் வாரி / சைஸ் வாரி / கவனிக்க" டேப்-கள் அறிக்கை-க்கு.', 'A manual entry is added only if its date is after the Busy "As On" date (since it may already be in Busy); if it is not in Busy, mark it. The same number appears in Reports, Dashboard and Net Position. The "Item-wise / Size-wise / Notes" tabs are for the report.'),
      tr('ரெடி ஸ்டாக் → "⬇️ பிசி வடிவ எக்செல்": இஆர்பி கோடவுன் ஸ்டாக்-ஐ பிசி அறிக்கை வரிசையில் பதிவிறக்கம் செய்யலாம் (BCN காலி).', 'Ready Stock → "⬇️ Busy Format Excel": you can download ERP Godown stock in the Busy report order (BCN blank).'),
      tr('💰 நிகர நிலை (அட்மின் மட்டும்): ஸ்டாக் மதிப்பு தானாக; S.D, S.C, நிலையான சொத்துகள், கடன்கள், வங்கி, ரொக்கம், மற்ற சொத்து / கடன்களை உள்ளிட்டால் நிகர மதிப்பு உடனே தெரியும். "சேமி" செய்யாமல் மாற்றி முயற்சிக்கலாம்; தேதிக்கு ஸ்னாப்ஷாட் சேமித்தால் மாற்றத்தை ஒப்பிடலாம்.', '💰 Net Position (Admin only): stock value is automatic; enter S.D, S.C, fixed assets, loans, bank, cash and other assets / liabilities and Net Worth shows immediately. You can try changes without pressing "Save"; saving a snapshot for a date lets you compare the change.')
    ]
  },
  {
    key: 'all', icon: '⚠️', title: tr('பொதுவான தவறுகள் (தவிர்க்க)', 'Common mistakes (avoid)'),
    steps: [
      tr('ஒரே ஸ்டாக்-ஐ இரண்டு முறை பதிவு செய்வது (குறிப்பாக தொடக்க ஸ்டாக்).', 'Recording the same stock twice (especially Opening Stock).'),
      tr('ஷோரூம் விற்பனையை விற்பனை என்று பதிவு செய்யாமல் விடுவது.', 'Leaving a showroom sale unrecorded as "Sale".'),
      tr('டிசைன் / நிறம்-ஐப் பட்டியலில் தேடாமல் புதிதாகத் தட்டச்சு செய்வது (பெயர் வேறுபடும்).', 'Typing a new design / color instead of searching the list (the name will differ).'),
      tr('சேமி அழுத்திய பிறகு பச்சைச் செய்தி வரும் வரை பக்கத்தை மூடுவது.', 'Closing the page before the green message appears after pressing Save.'),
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
