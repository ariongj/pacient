/**
 * Albanian (sq) translations for ending a customer: the director's request, the facility export, closing and the operator's side, keyed by the English source text. Keep {placeholders}.
 * Round 3, builder C4.
 */
export const offboarding: Record<string, string> = {
  'End the service': 'Përfundoni shërbimin',
  // Statuses.
  'Requested|offboarding': 'Kërkuar',
  'Scheduled|offboarding': 'Planifikuar',
  'Export ready|offboarding': 'Eksporti gati',
  'Closed|offboarding': 'Mbyllur',
  'Withdrawn|offboarding': 'Tërhequr',
  'Not started|export': 'Pa filluar',
  'Being prepared|export': 'Në përgatitje',
  'Ready|export': 'Gati',
  'Failed|export': 'Dështoi',
  'The end of the service is not scheduled.': 'Përfundimi i shërbimit nuk është planifikuar.',
  'The agreed end date has not passed yet.': 'Data e rënë dakord e përfundimit nuk ka kaluar ende.',
  'No director has confirmed yet.': 'Asnjë drejtor nuk ka konfirmuar ende.',
  'An export is being prepared.': 'Një eksport është në përgatitje.',
  // Work still open at the facility.
  '{count} patient admitted': '{count} pacient i shtruar',
  '{count} patients admitted': '{count} pacientë të shtruar',
  '{count} patient in the emergency department': '{count} pacient në urgjencë',
  '{count} patients in the emergency department': '{count} pacientë në urgjencë',
  '{count} appointment booked from today': '{count} termin i rezervuar nga sot',
  '{count} appointments booked from today': '{count} termine të rezervuara nga sot',
  '{count} referral waiting for your facility': '{count} referim që pret institucionin tuaj',
  '{count} referrals waiting for your facility': '{count} referime që presin institucionin tuaj',
  '{count} laboratory order without a result': '{count} kërkesë për analizë pa rezultat',
  '{count} laboratory orders without a result': '{count} kërkesa për analiza pa rezultat',
  // The operator's side (platform overview and facility page).
  'Facilities leaving the service': 'Institucionet që largohen nga shërbimi',
  'To schedule': 'Për t’u planifikuar',
  'Ready to close': 'Gati për mbyllje',
  'Agreed end date': 'Data e rënë dakord e përfundimit',
  'Ending the service': 'Përfundimi i shërbimit',
  'Change the agreed end date': 'Ndryshoni datën e rënë dakord të përfundimit',
  'Schedule the end': 'Planifikoni përfundimin',
  'Close the facility’s accounts': 'Mbyllni llogaritë e institucionit',
  'Wished end date': 'Data e dëshiruar e përfundimit',
  'Note to the facility': 'Shënim për institucionin',
  'prepared {date}': 'përgatitur më {date}',
  'downloaded {date}': 'shkarkuar më {date}',
  'not downloaded yet': 'ende i pashkarkuar',
  'deleted from the server': 'fshirë nga serveri',
  'SHA-256 of the export': 'SHA-256 i eksportit',
  'Director’s confirmation': 'Konfirmimi i drejtorit',
  'The facility has left the service.': 'Institucioni është larguar nga shërbimi.',
  'Its staff accounts are disabled. Its patients’ records stay in the national record, visible to the patients and to the facilities that treat them.':
    'Llogaritë e stafit të tij janë çaktivizuar. Kartelat e pacientëve të tij mbeten në regjistrin kombëtar, të dukshme për pacientët dhe për institucionet që i trajtojnë.',
  'The export is encrypted to the facility’s own key: you see its status, size and hash, never its content. Nothing is restricted for the facility until you close it.':
    'Eksporti është i enkriptuar me çelësin e vetë institucionit: ju shihni gjendjen, madhësinë dhe hash-in e tij, kurrë përmbajtjen. Asgjë nuk kufizohet për institucionin derisa ta mbyllni.',
  'The subscription is cancelled for that date unless it has ended or is cancelled already: as of that date when it has passed, at the end of the period when its last day is the date, otherwise automatically once the date has passed. The directors are told.':
    'Abonimi anulohet për atë datë, përveç nëse ka përfunduar ose është anuluar tashmë: me atë datë nëse ajo ka kaluar, në fund të periudhës nëse dita e saj e fundit është kjo datë, përndryshe automatikisht pasi të kalojë data. Drejtorët njoftohen.',
  'A later date withdraws the cancellation made for the earlier one, so the subscription renews until the new date. Once the subscription has ended for the earlier date, a later one needs a new subscription first.':
    'Një datë më e vonë e tërheq anulimin e bërë për datën e mëparshme, që abonimi të rinovohet deri në datën e re. Pasi abonimi të ketë përfunduar për datën e mëparshme, për një datë më të vonë duhet më parë një abonim i ri.',
  'Agreed end date (last day of the service)':
    'Data e rënë dakord e përfundimit (dita e fundit e shërbimit)',
  'As in the contract.': 'Siç është në kontratë.',
  'Shown to the facility’s directors and in the subscription’s history.':
    'U shfaqet drejtorëve të institucionit dhe në historikun e abonimit.',
  'It cannot be closed yet.': 'Ende nuk mund të mbyllet.',
  'Closing, at once and for good:': 'Mbyllja, menjëherë dhe përfundimisht:',
  'disables every staff account of the facility and ends their sessions;':
    'çaktivizon çdo llogari të stafit të institucionit dhe u përfundon seancat;',
  'switches off its laboratory connections;': 'fik lidhjet e tij me laboratorët;',
  'marks the facility inactive and ends a subscription still running;':
    'e shënon institucionin si joaktiv dhe përfundon abonimin nëse është ende aktiv;',
  'deletes the export from the server and tells the Ministry.':
    'fshin eksportin nga serveri dhe njofton Ministrinë.',
  'Nothing clinical is changed or deleted.': 'Asgjë klinike nuk ndryshohet e as nuk fshihet.',
  'Patients keep their accounts and their records stay in the national record, visible to them and to the facilities that treat them.':
    'Pacientët i mbajnë llogaritë e tyre dhe kartelat e tyre mbeten në regjistrin kombëtar, të dukshme për ta dhe për institucionet që i trajtojnë.',
  'I have checked the contract and the director’s confirmation':
    'E kam kontrolluar kontratën dhe konfirmimin e drejtorit',
  // The director's page.
  'Ending the service closes your facility’s staff accounts and its contract. Patient records stay in the national record, for the patients and for every facility that treats them.':
    'Përfundimi i shërbimit mbyll llogaritë e stafit të institucionit tuaj dhe kontratën e tij. Kartelat e pacientëve mbeten në regjistrin kombëtar, për pacientët dhe për çdo institucion që i trajton.',
  'You ask here, with the reason and the end date you wish.':
    'Ju e kërkoni këtu, me arsyen dhe datën e përfundimit që dëshironi.',
  'The operator schedules the end with the date agreed in your contract.':
    'Operatori e planifikon përfundimin me datën e rënë dakord në kontratën tuaj.',
  'You export your patients’ records, encrypted to your facility’s own key, and download them.':
    'Ju eksportoni kartelat e pacientëve tuaj, të enkriptuara me çelësin e vetë institucionit, dhe i shkarkoni.',
  'A director confirms: “We have our data, close our accounts”.':
    'Një drejtor konfirmon: “I kemi të dhënat tona, mbyllni llogaritë tona”.',
  'After the agreed date the operator closes your staff accounts. Until then everything works as usual.':
    'Pas datës së rënë dakord operatori mbyll llogaritë e stafit tuaj. Deri atëherë gjithçka funksionon si zakonisht.',
  'Ask to end the service': 'Kërkoni përfundimin e shërbimit',
  'Why does your facility leave the service?': 'Pse largohet institucioni juaj nga shërbimi?',
  'Optional. The end date agreed in your contract applies.':
    'Opsionale. Vlen data e përfundimit e rënë dakord në kontratën tuaj.',
  '{date} (last day of the service)': '{date} (dita e fundit e shërbimit)',
  'Not scheduled yet: the operator schedules it with the date in your contract.':
    'Ende e paplanifikuar: operatori e planifikon me datën në kontratën tuaj.',
  'Note from the operator': 'Shënim nga operatori',
  'Your request to end the service': 'Kërkesa juaj për përfundimin e shërbimit',
  'Withdraw the request': 'Tërhiqni kërkesën',
  'Until the operator closes the accounts, sign-in and clinical work go on as usual. Questions about the contract go to the operator.':
    'Derisa operatori të mbyllë llogaritë, kyçja dhe puna klinike vazhdojnë si zakonisht. Pyetjet për kontratën drejtojini te operatori.',
  'Export of your facility’s data': 'Eksporti i të dhënave të institucionit tuaj',
  'The export holds, for each patient whose primary facility is yours, the complete record in FHIR (Patient/$everything) and the list of their documents. It is encrypted to your facility’s age public key: only whoever holds the secret key can open it – not the operator.':
    'Eksporti përmban, për çdo pacient institucioni primar i të cilit është i juaji, kartelën e plotë në FHIR (Patient/$everything) dhe listën e dokumenteve të tij. Është i enkriptuar me çelësin publik age të institucionit tuaj: vetëm ai që ka çelësin sekret mund ta hapë – jo operatori.',
  'Possible once the operator has scheduled the end.':
    'E mundur pasi operatori ta ketë planifikuar përfundimin.',
  'The export is being prepared.': 'Eksporti është në përgatitje.',
  'This page updates by itself; the directors are also told when it is ready.':
    'Kjo faqe përditësohet vetë; drejtorët njoftohen gjithashtu kur të jetë gati.',
  'The export failed.': 'Eksporti dështoi.',
  'Start it again. If it fails again, contact the operator.':
    'Niseni përsëri. Nëse dështon përsëri, kontaktoni operatorin.',
  'How to make the facility’s key': 'Si të krijoni çelësin e institucionit',
  'On a secure computer of the facility, with the age tool installed, run the command below once. It prints the public key (age1…) to enter here; keep the file with the secret key safe and offline – without it the export cannot be opened.':
    'Në një kompjuter të sigurt të institucionit, me mjetin age të instaluar, ekzekutoni një herë komandën më poshtë. Ajo shfaq çelësin publik (age1…) që duhet futur këtu; ruajeni skedarin me çelësin sekret të sigurt dhe jashtë linje – pa të eksporti nuk mund të hapet.',
  'The facility’s age public key': 'Çelësi publik age i institucionit',
  'This is a secret key: never share it. Enter the public key (age1…) that belongs to it.':
    'Ky është një çelës sekret: mos e ndani kurrë. Futni çelësin publik (age1…) që i përket.',
  'Start a new export': 'Nisni një eksport të ri',
  'Start the export': 'Nisni eksportin',
  Prepared: 'Përgatitur',
  'SHA-256 of the file': 'SHA-256 i skedarit',
  'Encrypted to': 'Enkriptuar për',
  Downloaded: 'Shkarkuar',
  'The file is deleted from the server on {date}, 30 days after the first download.':
    'Skedari fshihet nga serveri më {date}, 30 ditë pas shkarkimit të parë.',
  'Download link': 'Lidhja e shkarkimit',
  'Download the export': 'Shkarkoni eksportin',
  'The link, to download on another computer': 'Lidhja, për ta shkarkuar në një kompjuter tjetër',
  'Opening it shows a page with a button: only the button downloads the file, so a link checker in an e-mail does not use it up.':
    'Kur hapet, shfaq një faqe me një buton: vetëm butoni e shkarkon skedarin, kështu që kontrolli i lidhjeve në një e-mail nuk e përdor atë.',
  'It works once, until {date}. Check the SHA-256 of the file after downloading.':
    'Funksionon një herë, deri më {date}. Kontrolloni SHA-256 të skedarit pas shkarkimit.',
  'A download link made earlier works until {date}; a new one replaces it.':
    'Një lidhje shkarkimi e krijuar më parë funksionon deri më {date}; një e re e zëvendëson.',
  'A download link works once, for {hours} hours.':
    'Një lidhje shkarkimi funksionon një herë, për {hours} orë.',
  'Make a download link': 'Krijoni një lidhje shkarkimi',
  'How to open the export': 'Si ta hapni eksportin',
  'On the computer with the facility’s secret key:':
    'Në kompjuterin me çelësin sekret të institucionit:',
  'Each line is one JSON object: first a description, then each patient’s FHIR bundle followed by the list of their documents, and last the counts.':
    'Çdo rresht është një objekt JSON: së pari një përshkrim, pastaj paketa FHIR e çdo pacienti e ndjekur nga lista e dokumenteve të tij, dhe në fund numrat.',
  'The file was deleted from the server 30 days after it was downloaded.':
    'Skedari u fshi nga serveri 30 ditë pasi u shkarkua.',
  'Confirm: we have our data, close our accounts':
    'Konfirmoni: i kemi të dhënat tona, mbyllni llogaritë tona',
  'Still open at your facility': 'Ende e hapur në institucionin tuaj',
  'Move or finish this work before the end of the service: closing does not wait for it. Patients keep their records.':
    'Transferojeni ose përfundojeni këtë punë para përfundimit të shërbimit: mbyllja nuk e pret. Pacientët i mbajnë kartelat e tyre.',
  'Confirmed on {date} by {name}.': 'Konfirmuar më {date} nga {name}.',
  'The operator closes the staff accounts after {date}.':
    'Operatori i mbyll llogaritë e stafit pas {date}.',
  'You have not downloaded an export yet.': 'Ende nuk keni shkarkuar asnjë eksport.',
  'Once the accounts are closed, your staff can no longer see the records in Pacient.':
    'Pasi të mbyllen llogaritë, stafi juaj nuk mund t’i shohë më kartelat në Pacient.',
  'After the agreed end date the operator disables every staff account of your facility and ends their sessions. Patients’ accounts and records are not affected. The operator closes; nothing happens by itself.':
    'Pas datës së rënë dakord të përfundimit operatori çaktivizon çdo llogari të stafit të institucionit tuaj dhe u përfundon seancat. Llogaritë dhe kartelat e pacientëve nuk preken. Mbyll operatori; asgjë nuk ndodh vetvetiu.',
  'We have our data, close our accounts': 'I kemi të dhënat tona, mbyllni llogaritë tona',
  // The subscription page.
  'Open the request to end the service': 'Hapni kërkesën për përfundimin e shërbimit',
  'Agreed end of the service: {date}.': 'Përfundimi i rënë dakord i shërbimit: {date}.',
  'The operator has not scheduled the end yet.': 'Operatori nuk e ka planifikuar ende përfundimin.',
  'Export: {status}.': 'Eksporti: {status}.',
  'If your facility stops using Pacient, ask for the end of the service here. Patient records stay in the national record.':
    'Nëse institucioni juaj ndalon së përdoruri Pacient, kërkoni përfundimin e shërbimit këtu. Kartelat e pacientëve mbeten në regjistrin kombëtar.',
  // Messages from the server.
  'Your facility has already asked to end the service.':
    'Institucioni juaj ka kërkuar tashmë përfundimin e shërbimit.',
  'This request to end the service is closed or withdrawn.':
    'Kjo kërkesë për përfundimin e shërbimit është mbyllur ose tërhequr.',
  'The operator has not scheduled the end of the service yet: the export and the confirmation are possible once it has.':
    'Operatori nuk e ka planifikuar ende përfundimin e shërbimit: eksporti dhe konfirmimi janë të mundshme pasi ta ketë bërë.',
  'The export is being prepared. Wait until it is ready.':
    'Eksporti është në përgatitje. Prisni derisa të jetë gati.',
  'There is no export to download. Start one first.':
    'Nuk ka eksport për t’u shkarkuar. Nisni një më parë.',
  'This download link is not valid: it was used, it expired or it never existed.':
    'Kjo lidhje shkarkimi nuk është e vlefshme: është përdorur, ka skaduar ose nuk ka ekzistuar kurrë.',
  'The export is no longer on the server. Start a new one.':
    'Eksporti nuk është më në server. Nisni një të ri.',
  'The subscription has already ended. To agree a later end of the service, start a new subscription for the facility first.':
    'Abonimi ka përfunduar tashmë. Për të rënë dakord për një përfundim më të vonë të shërbimit, nisni më parë një abonim të ri për institucionin.',
  'The wished end date cannot be in the past.':
    'Data e dëshiruar e përfundimit nuk mund të jetë në të kaluarën.',
  'This is not an age public key. A public key starts with age1 and is printed by age-keygen.':
    'Ky nuk është çelës publik age. Çelësi publik fillon me age1 dhe shfaqet nga age-keygen.',
  'A director has already confirmed.': 'Një drejtor ka konfirmuar tashmë.',
  'It can be closed once the agreed end date has passed and a director has confirmed.':
    'Mund të mbyllet pasi të kalojë data e rënë dakord e përfundimit dhe një drejtor të ketë konfirmuar.',
  'Request to end the service not found': 'Kërkesa për përfundimin e shërbimit nuk u gjet',
  // Withdrawing once scheduled, the key, the link, after closing.
  'Withdraw: the facility stays': 'Tërhiqeni: institucioni mbetet',
  'The request to end the service is withdrawn.':
    'Kërkesa për përfundimin e shërbimit është tërhequr.',
  'The facility goes on as before and its directors are told. If its subscription was cancelled for the end of the service, reactivate it below.':
    'Institucioni vazhdon si më parë dhe drejtorët e tij njoftohen. Nëse abonimi i tij është anuluar për përfundimin e shërbimit, riaktivizojeni më poshtë.',
  'Before it can be closed:': 'Para se të mund të mbyllet:',
  'When the facility stays after all (for example with a new agreement). Nothing changes for it; an export on the server is deleted. A subscription cancelled for the end stays cancelled until you reactivate it.':
    'Kur institucioni mbetet në fund të fundit (për shembull me një marrëveshje të re). Asgjë nuk ndryshon për të; eksporti në server fshihet. Abonimi i anuluar për përfundimin mbetet i anuluar derisa ta riaktivizoni.',
  'Recorded in the audit trail; the directors are told.':
    'Regjistrohet në gjurmën e auditimit; drejtorët njoftohen.',
  'The end of the service is scheduled with the date agreed in your contract. If your facility wants to stay, contact the operator.':
    'Përfundimi i shërbimit është planifikuar me datën e rënë dakord në kontratën tuaj. Nëse institucioni juaj dëshiron të mbetet, kontaktoni operatorin.',
  'Your facility keeps using the service as before. You can ask again later if it leaves after all.':
    'Institucioni juaj vazhdon ta përdorë shërbimin si më parë. Mund ta kërkoni përsëri më vonë nëse largohet në fund të fundit.',
  'Enter the public key.': 'Futni çelësin publik.',
  'The new export replaces the current one and its link. You may be asked for your password again.':
    'Eksporti i ri zëvendëson atë aktual dhe lidhjen e tij. Mund t’ju kërkohet përsëri fjalëkalimi.',
  'You may be asked for your password again: the export holds every patient’s record.':
    'Mund t’ju kërkohet përsëri fjalëkalimi: eksporti përmban kartelën e çdo pacienti.',
  'The link was used.': 'Lidhja u përdor.',
  'Check that the SHA-256 of the downloaded file is the one above. If the download broke off, make a new link.':
    'Kontrolloni që SHA-256 i skedarit të shkarkuar të jetë ai më lart. Nëse shkarkimi u ndërpre, krijoni një lidhje të re.',
  'Until then everything works as usual.': 'Deri atëherë gjithçka funksionon si zakonisht.',
  'The service has ended': 'Shërbimi ka përfunduar',
  'Your facility left the service on {date}.': 'Institucioni juaj u largua nga shërbimi më {date}.',
};
