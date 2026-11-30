/**
 * Serbian (sr-Latn) translations for taking over a patient whose facility has left the service:
 * the search result, the registration conflict, the take-over and the server's messages about it,
 * keyed by the English source text. Keep {placeholders}.
 */
export const takeover: Record<string, string> = {
  'Registered at a facility that has left the service':
    'Registrovan u ustanovi koja je napustila uslugu',
  '{name}, born {date}': '{name}, rođen(a) {date}',
  'Nobody at that facility can refer the patient any more. After checking the identity document, take the patient into your facility’s care.':
    'Niko u toj ustanovi više ne može da uputi pacijenta. Nakon provere ličnog dokumenta, preuzmite pacijenta u negu Vaše ustanove.',
  'In an emergency, open the record with emergency access.':
    'U hitnom slučaju otvorite karton hitnim pristupom.',
  'This national ID belongs to {name}, born {date}, whose facility has left the Pacient service. Do not register the patient again: take the patient into your facility’s care.':
    'Ovaj lični broj pripada osobi {name}, rođenoj {date}, čija je ustanova napustila uslugu Pacient. Ne registrujte pacijenta ponovo: preuzmite ga u negu Vaše ustanove.',
  'Take into your facility’s care': 'Preuzmite u negu Vaše ustanove',
  'Take into our care': 'Preuzmi u našu negu',
  'The patient becomes a patient of your facility, as if registered here: care team, records and online booking.':
    'Pacijent postaje pacijent Vaše ustanove, kao da je ovde registrovan: tim za negu, karton i zakazivanje preko interneta.',
  'The record itself does not change.': 'Sam karton se ne menja.',
  'It is recorded in the audit trail and in the patient’s access log, and the patient is told.':
    'Beleži se u revizionom dnevniku i u dnevniku pristupa pacijenta, a pacijent se obaveštava.',
  'Date of birth on the identity document': 'Datum rođenja iz ličnog dokumenta',
  'It must match the record exactly. After three wrong dates you wait 24 hours before trying again.':
    'Mora se tačno poklapati sa kartonom. Posle tri pogrešna datuma čekate 24 sata pre novog pokušaja.',
  '{count} attempt left': 'Preostao je {count} pokušaj',
  '{count} attempts left': 'Preostalo pokušaja: {count}',
  '{name} is now a patient of your facility.': '{name} je sada pacijent Vaše ustanove.',
  'Join the care team from the chart to open the record.':
    'Pridružite se timu za negu iz kartona da biste ga otvorili.',
  'The patient is now in your facility’s patient list.':
    'Pacijent je sada na listi pacijenata Vaše ustanove.',
  // Access log and audit views.
  'Taken over from a facility that left the service':
    'Preuzet od ustanove koja je napustila uslugu',
  'Take-over refused: the date of birth did not match':
    'Preuzimanje odbijeno: datum rođenja se nije poklapao',
  // Server messages (shown through ErrorAlert).
  'This patient is registered at a facility that has left the service. Take the patient into your facility’s care instead.':
    'Ovaj pacijent je registrovan u ustanovi koja je napustila uslugu. Umesto toga preuzmite pacijenta u negu Vaše ustanove.',
  'This patient is already registered at your facility':
    'Ovaj pacijent je već registrovan u Vašoj ustanovi',
  'Only staff of an active facility can take a patient into care':
    'Samo osoblje aktivne ustanove može da preuzme pacijenta u negu',
  'This patient is registered at another facility. Records are shared through a referral.':
    'Ovaj pacijent je registrovan u drugoj ustanovi. Kartoni se dele putem uputa.',
  'A record with a temporary number cannot be taken over':
    'Karton sa privremenim brojem ne može se preuzeti',
  'The date of birth does not match this patient’s record. Check the identity document.':
    'Datum rođenja se ne poklapa sa kartonom ovog pacijenta. Proverite lični dokument.',
  'Too many wrong dates of birth for this patient. Try again in 24 hours.':
    'Previše pogrešnih datuma rođenja za ovog pacijenta. Pokušajte ponovo za 24 sata.',
};
