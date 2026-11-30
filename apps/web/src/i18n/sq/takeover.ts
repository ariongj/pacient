/**
 * Albanian (sq) translations for taking over a patient whose facility has left the service: the
 * search result, the registration conflict, the take-over and the server's messages about it,
 * keyed by the English source text. Keep {placeholders}.
 */
export const takeover: Record<string, string> = {
  'Registered at a facility that has left the service':
    'I regjistruar në një institucion që është larguar nga shërbimi',
  '{name}, born {date}': '{name}, lindur më {date}',
  'Nobody at that facility can refer the patient any more. After checking the identity document, take the patient into your facility’s care.':
    'Askush në atë institucion nuk mund ta referojë më pacientin. Pasi të keni kontrolluar dokumentin e identitetit, merreni pacientin në kujdesin e institucionit tuaj.',
  'In an emergency, open the record with emergency access.':
    'Në urgjencë, hapeni kartelën me qasje emergjente.',
  'This national ID belongs to {name}, born {date}, whose facility has left the Pacient service. Do not register the patient again: take the patient into your facility’s care.':
    'Ky numër personal i përket {name}, lindur më {date}, institucioni i të cilit është larguar nga shërbimi Pacient. Mos e regjistroni pacientin përsëri: merreni në kujdesin e institucionit tuaj.',
  'Take into your facility’s care': 'Merreni në kujdesin e institucionit tuaj',
  'Take into our care': 'Merre në kujdesin tonë',
  'The patient becomes a patient of your facility, as if registered here: care team, records and online booking.':
    'Pacienti bëhet pacient i institucionit tuaj, njësoj si i regjistruar këtu: ekipi i kujdesit, kartela dhe rezervimi në internet.',
  'The record itself does not change.': 'Vetë kartela nuk ndryshon.',
  'It is recorded in the audit trail and in the patient’s access log, and the patient is told.':
    'Regjistrohet në regjistrin e auditimit dhe në regjistrin e qasjeve të pacientit, dhe pacienti njoftohet.',
  'Date of birth on the identity document': 'Data e lindjes në dokumentin e identitetit',
  'It must match the record exactly. After three wrong dates you wait 24 hours before trying again.':
    'Duhet të përputhet saktësisht me kartelën. Pas tri datave të gabuara prisni 24 orë para se të provoni përsëri.',
  '{count} attempt left': 'Ju ka mbetur {count} përpjekje',
  '{count} attempts left': 'Ju kanë mbetur {count} përpjekje',
  '{name} is now a patient of your facility.': '{name} tani është pacient i institucionit tuaj.',
  'Join the care team from the chart to open the record.':
    'Bashkohuni me ekipin e kujdesit nga kartela për ta hapur atë.',
  'The patient is now in your facility’s patient list.':
    'Pacienti tani është në listën e pacientëve të institucionit tuaj.',
  // Access log and audit views.
  'Taken over from a facility that left the service':
    'Marrë në kujdes nga një institucion që u largua nga shërbimi',
  'Take-over refused: the date of birth did not match':
    'Marrja në kujdes u refuzua: data e lindjes nuk përputhej',
  // Server messages (shown through ErrorAlert).
  'This patient is registered at a facility that has left the service. Take the patient into your facility’s care instead.':
    'Ky pacient është i regjistruar në një institucion që është larguar nga shërbimi. Në vend të kësaj, merreni pacientin në kujdesin e institucionit tuaj.',
  'This patient is already registered at your facility':
    'Ky pacient është tashmë i regjistruar në institucionin tuaj',
  'Only staff of an active facility can take a patient into care':
    'Vetëm stafi i një institucioni aktiv mund ta marrë një pacient në kujdes',
  'This patient is registered at another facility. Records are shared through a referral.':
    'Ky pacient është i regjistruar në një institucion tjetër. Kartelat ndahen përmes referimit.',
  'A record with a temporary number cannot be taken over':
    'Një kartelë me numër të përkohshëm nuk mund të merret në kujdes',
  'The date of birth does not match this patient’s record. Check the identity document.':
    'Data e lindjes nuk përputhet me kartelën e këtij pacienti. Kontrolloni dokumentin e identitetit.',
  'Too many wrong dates of birth for this patient. Try again in 24 hours.':
    'Shumë data të gabuara lindjeje për këtë pacient. Provoni përsëri pas 24 orësh.',
};
