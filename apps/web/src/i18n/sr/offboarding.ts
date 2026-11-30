/**
 * Serbian (sr) translations for ending a customer: the director's request, the facility export, closing and the operator's side, keyed by the English source text. Keep {placeholders}.
 * Round 3, builder C4.
 */
export const offboarding: Record<string, string> = {
  'End the service': 'Okončajte uslugu',
  // Statuses.
  'Requested|offboarding': 'Zatraženo',
  'Scheduled|offboarding': 'Zakazano',
  'Export ready|offboarding': 'Izvoz spreman',
  'Closed|offboarding': 'Zatvoreno',
  'Withdrawn|offboarding': 'Povučeno',
  'Not started|export': 'Nije pokrenut',
  'Being prepared|export': 'U pripremi',
  'Ready|export': 'Spreman',
  'Failed|export': 'Nije uspeo',
  'The end of the service is not scheduled.': 'Okončanje usluge nije zakazano.',
  'The agreed end date has not passed yet.': 'Dogovoreni datum okončanja još nije prošao.',
  'No director has confirmed yet.': 'Nijedan direktor još nije potvrdio.',
  'An export is being prepared.': 'Izvoz je u pripremi.',
  // Work still open at the facility.
  '{count} patient admitted': '{count} hospitalizovan pacijent',
  '{count} patients admitted': '{count} hospitalizovanih pacijenata',
  '{count} patient in the emergency department': '{count} pacijent u urgentnom centru',
  '{count} patients in the emergency department': '{count} pacijenata u urgentnom centru',
  '{count} appointment booked from today': '{count} zakazan termin od danas',
  '{count} appointments booked from today': '{count} zakazanih termina od danas',
  '{count} referral waiting for your facility': '{count} uput čeka vašu ustanovu',
  '{count} referrals waiting for your facility': '{count} uputa čeka vašu ustanovu',
  '{count} laboratory order without a result': '{count} laboratorijski nalog bez rezultata',
  '{count} laboratory orders without a result': '{count} laboratorijskih naloga bez rezultata',
  // The operator's side (platform overview and facility page).
  'Facilities leaving the service': 'Ustanove koje napuštaju uslugu',
  'To schedule': 'Za zakazivanje',
  'Ready to close': 'Spremno za zatvaranje',
  'Agreed end date': 'Dogovoreni datum okončanja',
  'Ending the service': 'Okončanje usluge',
  'Change the agreed end date': 'Promenite dogovoreni datum okončanja',
  'Schedule the end': 'Zakažite okončanje',
  'Close the facility’s accounts': 'Zatvorite naloge ustanove',
  'Wished end date': 'Željeni datum okončanja',
  'Note to the facility': 'Napomena za ustanovu',
  'prepared {date}': 'pripremljen {date}',
  'downloaded {date}': 'preuzet {date}',
  'not downloaded yet': 'još nije preuzet',
  'deleted from the server': 'obrisan sa servera',
  'SHA-256 of the export': 'SHA-256 izvoza',
  'Director’s confirmation': 'Potvrda direktora',
  'The facility has left the service.': 'Ustanova je napustila uslugu.',
  'Its staff accounts are disabled. Its patients’ records stay in the national record, visible to the patients and to the facilities that treat them.':
    'Nalozi njenog osoblja su onemogućeni. Kartoni njenih pacijenata ostaju u nacionalnom registru, vidljivi pacijentima i ustanovama koje ih leče.',
  'The export is encrypted to the facility’s own key: you see its status, size and hash, never its content. Nothing is restricted for the facility until you close it.':
    'Izvoz je šifrovan ključem same ustanove: vidite njegov status, veličinu i heš, nikada sadržaj. Ništa se ne ograničava ustanovi dok je ne zatvorite.',
  'The subscription is cancelled for that date unless it has ended or is cancelled already: as of that date when it has passed, at the end of the period when its last day is the date, otherwise automatically once the date has passed. The directors are told.':
    'Pretplata se otkazuje za taj datum osim ako je već završena ili otkazana: sa tim datumom ako je prošao, na kraju perioda ako je njegov poslednji dan taj datum, inače automatski kada datum prođe. Direktori se obaveštavaju.',
  'A later date withdraws the cancellation made for the earlier one, so the subscription renews until the new date. Once the subscription has ended for the earlier date, a later one needs a new subscription first.':
    'Kasniji datum povlači otkazivanje napravljeno za raniji, pa se pretplata obnavlja do novog datuma. Kada se pretplata završi za raniji datum, za kasniji je prvo potrebna nova pretplata.',
  'Agreed end date (last day of the service)': 'Dogovoreni datum okončanja (poslednji dan usluge)',
  'As in the contract.': 'Kao u ugovoru.',
  'Shown to the facility’s directors and in the subscription’s history.':
    'Prikazuje se direktorima ustanove i u istoriji pretplate.',
  'It cannot be closed yet.': 'Još ne može da se zatvori.',
  'Closing, at once and for good:': 'Zatvaranje, odmah i trajno:',
  'disables every staff account of the facility and ends their sessions;':
    'onemogućava svaki nalog osoblja ustanove i završava njihove sesije;',
  'switches off its laboratory connections;': 'isključuje njene veze sa laboratorijama;',
  'marks the facility inactive and ends a subscription still running;':
    'označava ustanovu kao neaktivnu i završava pretplatu ako je još aktivna;',
  'deletes the export from the server and tells the Ministry.':
    'briše izvoz sa servera i obaveštava Ministarstvo.',
  'Nothing clinical is changed or deleted.': 'Ništa kliničko se ne menja niti briše.',
  'Patients keep their accounts and their records stay in the national record, visible to them and to the facilities that treat them.':
    'Pacijenti zadržavaju svoje naloge, a njihovi kartoni ostaju u nacionalnom registru, vidljivi njima i ustanovama koje ih leče.',
  'I have checked the contract and the director’s confirmation':
    'Proverio/la sam ugovor i potvrdu direktora',
  // The director's page.
  'Ending the service closes your facility’s staff accounts and its contract. Patient records stay in the national record, for the patients and for every facility that treats them.':
    'Okončanje usluge zatvara naloge osoblja vaše ustanove i njen ugovor. Kartoni pacijenata ostaju u nacionalnom registru, za pacijente i za svaku ustanovu koja ih leči.',
  'You ask here, with the reason and the end date you wish.':
    'Ovde podnosite zahtev, sa razlogom i željenim datumom okončanja.',
  'The operator schedules the end with the date agreed in your contract.':
    'Operater zakazuje okončanje sa datumom dogovorenim u vašem ugovoru.',
  'You export your patients’ records, encrypted to your facility’s own key, and download them.':
    'Izvozite kartone svojih pacijenata, šifrovane ključem same ustanove, i preuzimate ih.',
  'A director confirms: “We have our data, close our accounts”.':
    'Direktor potvrđuje: „Imamo svoje podatke, zatvorite naše naloge”.',
  'After the agreed date the operator closes your staff accounts. Until then everything works as usual.':
    'Posle dogovorenog datuma operater zatvara naloge vašeg osoblja. Do tada sve radi kao i obično.',
  'Ask to end the service': 'Zatražite okončanje usluge',
  'Why does your facility leave the service?': 'Zašto vaša ustanova napušta uslugu?',
  'Optional. The end date agreed in your contract applies.':
    'Opciono. Važi datum okončanja dogovoren u vašem ugovoru.',
  '{date} (last day of the service)': '{date} (poslednji dan usluge)',
  'Not scheduled yet: the operator schedules it with the date in your contract.':
    'Još nije zakazano: operater ga zakazuje sa datumom iz vašeg ugovora.',
  'Note from the operator': 'Napomena operatera',
  'Your request to end the service': 'Vaš zahtev za okončanje usluge',
  'Withdraw the request': 'Povucite zahtev',
  'Until the operator closes the accounts, sign-in and clinical work go on as usual. Questions about the contract go to the operator.':
    'Dok operater ne zatvori naloge, prijava i klinički rad se nastavljaju kao i obično. Pitanja o ugovoru upućujte operateru.',
  'Export of your facility’s data': 'Izvoz podataka vaše ustanove',
  'The export holds, for each patient whose primary facility is yours, the complete record in FHIR (Patient/$everything) and the list of their documents. It is encrypted to your facility’s age public key: only whoever holds the secret key can open it – not the operator.':
    'Izvoz sadrži, za svakog pacijenta čija je primarna ustanova vaša, kompletan karton u FHIR formatu (Patient/$everything) i spisak njegovih dokumenata. Šifrovan je javnim age ključem vaše ustanove: može da ga otvori samo onaj ko ima tajni ključ – ne operater.',
  'Possible once the operator has scheduled the end.': 'Moguće kada operater zakaže okončanje.',
  'The export is being prepared.': 'Izvoz se priprema.',
  'This page updates by itself; the directors are also told when it is ready.':
    'Ova stranica se sama osvežava; direktori se takođe obaveštavaju kada bude spreman.',
  'The export failed.': 'Izvoz nije uspeo.',
  'Start it again. If it fails again, contact the operator.':
    'Pokrenite ga ponovo. Ako ponovo ne uspe, obratite se operateru.',
  'How to make the facility’s key': 'Kako napraviti ključ ustanove',
  'On a secure computer of the facility, with the age tool installed, run the command below once. It prints the public key (age1…) to enter here; keep the file with the secret key safe and offline – without it the export cannot be opened.':
    'Na bezbednom računaru ustanove, sa instaliranim alatom age, jednom pokrenite komandu ispod. Ona ispisuje javni ključ (age1…) koji unosite ovde; datoteku sa tajnim ključem čuvajte bezbedno i van mreže – bez nje izvoz ne može da se otvori.',
  'The facility’s age public key': 'Javni age ključ ustanove',
  'This is a secret key: never share it. Enter the public key (age1…) that belongs to it.':
    'Ovo je tajni ključ: nikada ga ne delite. Unesite javni ključ (age1…) koji mu pripada.',
  'Start a new export': 'Pokrenite novi izvoz',
  'Start the export': 'Pokrenite izvoz',
  Prepared: 'Pripremljen',
  'SHA-256 of the file': 'SHA-256 datoteke',
  'Encrypted to': 'Šifrovano za',
  Downloaded: 'Preuzeto',
  'The file is deleted from the server on {date}, 30 days after the first download.':
    'Datoteka se briše sa servera {date}, 30 dana posle prvog preuzimanja.',
  'Download link': 'Veza za preuzimanje',
  'Download the export': 'Preuzmite izvoz',
  'The link, to download on another computer': 'Veza, za preuzimanje na drugom računaru',
  'Opening it shows a page with a button: only the button downloads the file, so a link checker in an e-mail does not use it up.':
    'Kada se otvori, prikazuje stranicu sa dugmetom: samo dugme preuzima datoteku, pa je provera veza u e-poruci ne troši.',
  'It works once, until {date}. Check the SHA-256 of the file after downloading.':
    'Radi jednom, do {date}. Posle preuzimanja proverite SHA-256 datoteke.',
  'A download link made earlier works until {date}; a new one replaces it.':
    'Ranije napravljena veza za preuzimanje radi do {date}; nova je zamenjuje.',
  'A download link works once, for {hours} hours.':
    'Veza za preuzimanje radi jednom, {hours} sati.',
  'Make a download link': 'Napravite vezu za preuzimanje',
  'How to open the export': 'Kako otvoriti izvoz',
  'On the computer with the facility’s secret key:': 'Na računaru sa tajnim ključem ustanove:',
  'Each line is one JSON object: first a description, then each patient’s FHIR bundle followed by the list of their documents, and last the counts.':
    'Svaki red je jedan JSON objekat: prvo opis, zatim FHIR paket svakog pacijenta praćen spiskom njegovih dokumenata, i na kraju brojevi.',
  'The file was deleted from the server 30 days after it was downloaded.':
    'Datoteka je obrisana sa servera 30 dana posle preuzimanja.',
  'Confirm: we have our data, close our accounts':
    'Potvrdite: imamo svoje podatke, zatvorite naše naloge',
  'Still open at your facility': 'Još otvoreno u vašoj ustanovi',
  'Move or finish this work before the end of the service: closing does not wait for it. Patients keep their records.':
    'Premestite ili završite ovaj rad pre okončanja usluge: zatvaranje ga ne čeka. Pacijenti zadržavaju svoje kartone.',
  'Confirmed on {date} by {name}.': 'Potvrđeno {date}, potvrdio/la {name}.',
  'The operator closes the staff accounts after {date}.':
    'Operater zatvara naloge osoblja posle {date}.',
  'You have not downloaded an export yet.': 'Još niste preuzeli nijedan izvoz.',
  'Once the accounts are closed, your staff can no longer see the records in Pacient.':
    'Kada se nalozi zatvore, vaše osoblje više ne može da vidi kartone u Pacientu.',
  'After the agreed end date the operator disables every staff account of your facility and ends their sessions. Patients’ accounts and records are not affected. The operator closes; nothing happens by itself.':
    'Posle dogovorenog datuma okončanja operater onemogućava svaki nalog osoblja vaše ustanove i završava njihove sesije. Nalozi i kartoni pacijenata nisu pogođeni. Zatvara operater; ništa se ne dešava samo od sebe.',
  'We have our data, close our accounts': 'Imamo svoje podatke, zatvorite naše naloge',
  // The subscription page.
  'Open the request to end the service': 'Otvorite zahtev za okončanje usluge',
  'Agreed end of the service: {date}.': 'Dogovoreno okončanje usluge: {date}.',
  'The operator has not scheduled the end yet.': 'Operater još nije zakazao okončanje.',
  'Export: {status}.': 'Izvoz: {status}.',
  'If your facility stops using Pacient, ask for the end of the service here. Patient records stay in the national record.':
    'Ako vaša ustanova prestane da koristi Pacient, ovde zatražite okončanje usluge. Kartoni pacijenata ostaju u nacionalnom registru.',
  // Messages from the server.
  'Your facility has already asked to end the service.':
    'Vaša ustanova je već zatražila okončanje usluge.',
  'This request to end the service is closed or withdrawn.':
    'Ovaj zahtev za okončanje usluge je zatvoren ili povučen.',
  'The operator has not scheduled the end of the service yet: the export and the confirmation are possible once it has.':
    'Operater još nije zakazao okončanje usluge: izvoz i potvrda su mogući kada to uradi.',
  'The export is being prepared. Wait until it is ready.':
    'Izvoz se priprema. Sačekajte da bude spreman.',
  'There is no export to download. Start one first.':
    'Nema izvoza za preuzimanje. Prvo pokrenite jedan.',
  'This download link is not valid: it was used, it expired or it never existed.':
    'Ova veza za preuzimanje nije važeća: iskorišćena je, istekla je ili nikada nije postojala.',
  'The export is no longer on the server. Start a new one.':
    'Izvoz više nije na serveru. Pokrenite novi.',
  'The subscription has already ended. To agree a later end of the service, start a new subscription for the facility first.':
    'Pretplata je već završena. Da biste dogovorili kasnije okončanje usluge, prvo pokrenite novu pretplatu za ustanovu.',
  'The wished end date cannot be in the past.': 'Željeni datum okončanja ne može biti u prošlosti.',
  'This is not an age public key. A public key starts with age1 and is printed by age-keygen.':
    'Ovo nije javni age ključ. Javni ključ počinje sa age1 i ispisuje ga age-keygen.',
  'A director has already confirmed.': 'Direktor je već potvrdio.',
  'It can be closed once the agreed end date has passed and a director has confirmed.':
    'Može se zatvoriti kada prođe dogovoreni datum okončanja i direktor potvrdi.',
  'Request to end the service not found': 'Zahtev za okončanje usluge nije pronađen',
  // Withdrawing once scheduled, the key, the link, after closing.
  'Withdraw: the facility stays': 'Povucite: ustanova ostaje',
  'The request to end the service is withdrawn.': 'Zahtev za okončanje usluge je povučen.',
  'The facility goes on as before and its directors are told. If its subscription was cancelled for the end of the service, reactivate it below.':
    'Ustanova nastavlja kao do sada i njeni direktori su obavešteni. Ako je njena pretplata otkazana zbog okončanja usluge, ponovo je aktivirajte ispod.',
  'Before it can be closed:': 'Pre nego što može da se zatvori:',
  'When the facility stays after all (for example with a new agreement). Nothing changes for it; an export on the server is deleted. A subscription cancelled for the end stays cancelled until you reactivate it.':
    'Kada ustanova ipak ostaje (na primer uz novi dogovor). Za nju se ništa ne menja; izvoz na serveru se briše. Pretplata otkazana zbog okončanja ostaje otkazana dok je ponovo ne aktivirate.',
  'Recorded in the audit trail; the directors are told.':
    'Beleži se u revizijskom tragu; direktori su obavešteni.',
  'The end of the service is scheduled with the date agreed in your contract. If your facility wants to stay, contact the operator.':
    'Okončanje usluge je zakazano za datum dogovoren u vašem ugovoru. Ako vaša ustanova želi da ostane, obratite se operateru.',
  'Your facility keeps using the service as before. You can ask again later if it leaves after all.':
    'Vaša ustanova nastavlja da koristi uslugu kao do sada. Možete ponovo da zatražite kasnije ako ipak odlazi.',
  'Enter the public key.': 'Unesite javni ključ.',
  'The new export replaces the current one and its link. You may be asked for your password again.':
    'Novi izvoz zamenjuje trenutni i njegovu vezu. Možda će vam ponovo biti zatražena lozinka.',
  'You may be asked for your password again: the export holds every patient’s record.':
    'Možda će vam ponovo biti zatražena lozinka: izvoz sadrži karton svakog pacijenta.',
  'The link was used.': 'Veza je iskorišćena.',
  'Check that the SHA-256 of the downloaded file is the one above. If the download broke off, make a new link.':
    'Proverite da je SHA-256 preuzete datoteke onaj iznad. Ako je preuzimanje prekinuto, napravite novu vezu.',
  'Until then everything works as usual.': 'Do tada sve radi kao i obično.',
  'The service has ended': 'Usluga je okončana',
  'Your facility left the service on {date}.': 'Vaša ustanova je napustila uslugu {date}.',
};
