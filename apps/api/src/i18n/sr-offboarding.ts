/**
 * Serbian translations of server messages for ending a customer: the facility export, closing and the notice to the Ministry. English source texts are the keys.
 * Round 3, builder C4.
 */
export const srOffboarding: Record<string, string> = {
  '{facility} asked to end the service': '{facility} je zatražila okončanje usluge',
  '{facility} withdrew its request to end the service':
    '{facility} je povukla zahtev za okončanje usluge',
  'A director of {facility} confirmed that the facility has its data and can be closed':
    'Direktor ustanove {facility} je potvrdio da ustanova ima svoje podatke i da može biti zatvorena',
  'The end of the service for your facility is agreed for {date}':
    'Okončanje usluge za vašu ustanovu dogovoreno je za {date}',
  'The export of your facility’s data is ready to download':
    'Izvoz podataka vaše ustanove je spreman za preuzimanje',
  'The export of your facility’s data failed. Start it again on the End the service page; if it fails again, contact the operator.':
    'Izvoz podataka vaše ustanove nije uspeo. Pokrenite ga ponovo na stranici Okončajte uslugu; ako ponovo ne uspe, obratite se operateru.',
  '{facility} has left the Pacient service. Its staff accounts are closed; its patients’ records stay in the national record.':
    '{facility} je napustila uslugu Pacient. Nalozi njenog osoblja su zatvoreni; kartoni njenih pacijenata ostaju u nacionalnom registru.',
  'The request to end the service was withdrawn: your facility stays with Pacient':
    'Zahtev za okončanje usluge je povučen: vaša ustanova ostaje u usluzi Pacient',
  // The download link's page (shown by the API itself, also on a computer without the app).
  'Your facility’s export': 'Izvoz vaše ustanove',
  'This link downloads your facility’s export, encrypted to the facility’s own key. It works once: download it on the computer where the facility keeps its export.':
    'Ova veza preuzima izvoz vaše ustanove, šifrovan ključem same ustanove. Radi jednom: preuzmite ga na računaru na kojem ustanova čuva svoj izvoz.',
  'Download the export': 'Preuzmite izvoz',
  'The link works until {date}. After downloading, check that the SHA-256 of the file is the one shown on the End the service page.':
    'Veza radi do {date}. Posle preuzimanja proverite da je SHA-256 datoteke onaj prikazan na stranici Okončajte uslugu.',
  'This download link is not valid: it was used, it expired or it never existed.':
    'Ova veza za preuzimanje nije važeća: iskorišćena je, istekla je ili nikada nije postojala.',
  'The export is no longer on the server. Start a new one.':
    'Izvoz više nije na serveru. Pokrenite novi.',
  'A director makes a new download link on the End the service page.':
    'Direktor pravi novu vezu za preuzimanje na stranici Okončajte uslugu.',
};
