/**
 * Serbian (sr) translations for notices and maintenance windows, the service status when the API is down, and the privacy of operator data, keyed by the English source text. Keep {placeholders}.
 * Round 3, builder C2.
 */
export const notices: Record<string, string> = {
  Notices: 'Obaveštenja',
  'Information, maintenance windows and incidents shown to every user.':
    'Informacije, termini održavanja i incidenti koji se prikazuju svim korisnicima.',

  // The notices on every page, the sign-in page and the public pages.
  'Service disruption': 'Prekid usluge',
  'Maintenance in progress': 'Održavanje u toku',
  'Planned maintenance from {start} to {end}': 'Planirano održavanje od {start} do {end}',
  'Planned maintenance from {start}': 'Planirano održavanje od {start}',

  // When the API cannot be reached at sign-in.
  'The service is unavailable': 'Usluga nije dostupna',
  'Pacient cannot be reached at the moment. Try again in a few minutes.':
    'Pacient trenutno nije dostupan. Pokušajte ponovo za nekoliko minuta.',
  'Status of {date}': 'Stanje od {date}',
  'Health facilities follow their downtime procedures meanwhile.':
    'U međuvremenu zdravstvene ustanove slede procedure za prekid rada.',
  'Try again': 'Pokušaj ponovo',

  // Operator settings without the notice.
  'Company details, contacts and billing rules.': 'Podaci o kompaniji, kontakti i pravila naplate.',
  'Who runs the service and the billing rules.': 'Ko pruža uslugu i pravila naplate.',

  // The administrator's Notices page.
  'Planned maintenance': 'Planirano održavanje',
  'Information, maintenance windows and incidents for every user – at the top of every page, on the sign-in page and on the public pages.':
    'Informacije, termini održavanja i incidenti za sve korisnike – na vrhu svake stranice, na stranici za prijavu i na javnim stranicama.',
  'Showing now': 'Prikazuju se sada',
  'No notice is showing.': 'Nijedno obaveštenje se ne prikazuje.',
  'Starting later': 'Počinju kasnije',
  'No notice is planned.': 'Nijedno obaveštenje nije planirano.',
  'Publish a notice': 'Objavi obaveštenje',
  'Shown as': 'Prikazuje se kao',
  'Starts at': 'Počinje',
  'Leave empty to show it now.': 'Ostavite prazno da se prikaže odmah.',
  'Ends at': 'Završava se',
  'Leave empty to show it until you withdraw it.':
    'Ostavite prazno da se prikazuje dok ga ne povučete.',
  'An announced maintenance window is the moment for facilities to follow their downtime procedures: publish it at least a day ahead, with its start and end, and tell the directors by e-mail.':
    'Najavljeni termin održavanja je trenutak kada ustanove slede procedure za prekid rada: objavite ga najmanje dan ranije, sa početkom i krajem, i obavestite direktore e-poštom.',
  'Text in Albanian': 'Tekst na albanskom',
  'Required. Shown to everyone whose language has no text of its own.':
    'Obavezno. Prikazuje se svima čiji jezik nema sopstveni tekst.',
  'Text in Serbian': 'Tekst na srpskom',
  'Optional: without it, readers in Serbian see the Albanian text.':
    'Neobavezno: bez njega čitaoci na srpskom vide albanski tekst.',
  'Text in English': 'Tekst na engleskom',
  'Optional: without it, readers in English see the Albanian text.':
    'Neobavezno: bez njega čitaoci na engleskom vide albanski tekst.',
  'Also tell the directors and the Ministry by e-mail':
    'Obavesti i direktore i Ministarstvo e-poštom',
  'An important notification in each person’s language, in the app and by e-mail. For maintenance, a reminder follows an hour before it starts.':
    'Važno obaveštenje na jeziku svake osobe, u aplikaciji i e-poštom. Za održavanje podsetnik stiže sat vremena pre početka.',
  '{count} director or Ministry account was told.':
    'Obavešten je {count} nalog direktora ili Ministarstva.',
  '{count} director and Ministry accounts were told.':
    'Obavešteno je {count} naloga direktora i Ministarstva.',
  'From {start} to {end}': 'Od {start} do {end}',
  'From {start}, until it is withdrawn': 'Od {start}, dok se ne povuče',
  'Not written: the Albanian text is shown': 'Nije napisano: prikazuje se albanski tekst',
  'Published by {name} on {date}': 'Objavljeno: {name}, {date}',
  'Copied from the operator settings on {date}': 'Preuzeto iz podešavanja operatera, {date}',
  'Directors and the Ministry were told by e-mail':
    'Direktori i Ministarstvo su obavešteni e-poštom',
  'Reminder sent on {date}': 'Podsetnik poslat {date}',
  'Past notices': 'Prethodna obaveštenja',
  'No past notices yet': 'Još nema prethodnih obaveštenja',
  'Withdrawn by {name} on {date}': 'Povukao/la {name}, {date}',
  'Withdraw this notice?': 'Povući ovo obaveštenje?',
  'It disappears at once for everyone, and no reminder is sent. A published notice cannot be changed: to correct it, withdraw it and publish a new one.':
    'Odmah nestaje za sve i nijedan podsetnik se ne šalje. Objavljeno obaveštenje ne može da se menja: da biste ga ispravili, povucite ga i objavite novo.',

  // What the server answers on the Notices page (shown through ErrorAlert).
  'Enter the text in Albanian': 'Unesite tekst na albanskom',
  'The end must be in the future': 'Kraj mora biti u budućnosti',
  'Notice not found': 'Obaveštenje nije pronađeno',
  'This notice was already withdrawn': 'Ovo obaveštenje je već povučeno',
  'This notice has already ended': 'Ovo obaveštenje je već završeno',

  // Retention categories of the operator's own records (Data protection › Retention).
  'IP address and browser recorded with acceptances of the terms, the privacy notice and the facility agreements (the acceptance itself remains as proof)':
    'IP adresa i pregledač zabeleženi uz prihvatanja uslova, obaveštenja o privatnosti i ugovora ustanova (samo prihvatanje ostaje kao dokaz)',
  'Subject and messages of requests to the operator resolved long ago (the reference, category and dates remain)':
    'Tema i poruke zahteva operateru rešenih pre dugo vremena (referenca, kategorija i datumi ostaju)',
};
