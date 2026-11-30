/**
 * Serbian (sr) translations for directors' change requests to the subscription, the operator's queue and a new customer's readiness ("Getting started"), keyed by the English source text. Keep {placeholders}.
 * Round 3, builder C1.
 */
export const changerequests: Record<string, string> = {
  // Kinds and states of a request.
  'More staff accounts|change request': 'Više naloga osoblja',
  'Another plan|change request': 'Drugi plan',
  'Billing cycle|change request': 'Ciklus naplate',
  'Cancel at the end of the period|change request': 'Otkazivanje na kraju perioda',
  'Reactivate|change request': 'Ponovno aktiviranje',
  'Waiting for the operator|change request': 'Čeka operatera',
  'Approved|change request': 'Odobreno',
  'Declined|change request': 'Odbijeno',
  'Withdrawn|change request': 'Povučeno',
  '{count} staff accounts in total': 'Ukupno {count} naloga osoblja',
  'Billed yearly from the renewal': 'Godišnja naplata od obnove',
  'Billed monthly from the renewal': 'Mesečna naplata od obnove',
  'The subscription ends with the current period': 'Pretplata se završava sa tekućim periodom',
  // The director's "Request a change".
  'Request a change': 'Zatražite promenu',
  'The service operator decides on each request and you are notified of the decision. Nothing changes until then, and sign-in and clinical work are never affected.':
    'Operater usluge odlučuje o svakom zahtevu i obaveštava vas o odluci. Do tada se ništa ne menja, a prijava i klinički rad nikada nisu pogođeni.',
  'Your request was sent to the service operator.': 'Vaš zahtev je poslat operateru usluge.',
  '{request}: waiting for the service operator. Withdraw it to ask again.':
    '{request}: čeka operatera usluge. Povucite ga da biste ponovo zatražili.',
  'Request more seats': 'Zatražite više mesta',
  'Change plan': 'Promenite plan',
  'Switch to yearly billing': 'Pređite na godišnju naplatu',
  'Switch to monthly billing': 'Pređite na mesečnu naplatu',
  'Cancel at the end of the period': 'Otkažite na kraju perioda',
  'Plans to compare': 'Planovi za poređenje',
  'Per month': 'Mesečno',
  'Per year': 'Godišnje',
  'No longer offered': 'Više se ne nudi',
  'Yours: {seats}': 'Vaše: {seats}',
  'Your facility’s requests': 'Zahtevi vaše ustanove',
  'Asked by {name} on {date}': 'Zatražio/la {name}, {date}',
  'The service operator, {date}': 'Operater usluge, {date}',
  'Withdrawn by {name} on {date}': 'Povukao/la {name}, {date}',
  'Staff accounts in total': 'Ukupno naloga osoblja',
  'Now: {seats}. Ask for the total number your facility needs.':
    'Sada: {seats}. Zatražite ukupan broj koji je vašoj ustanovi potreban.',
  'Choose a plan': 'Izaberite plan',
  'During the trial the billing cycle changes at once to yearly.':
    'Tokom probnog perioda ciklus naplate odmah prelazi na godišnji.',
  'During the trial the billing cycle changes at once to monthly.':
    'Tokom probnog perioda ciklus naplate odmah prelazi na mesečni.',
  'From the renewal on {date} the subscription is billed yearly.':
    'Od obnove {date} pretplata se naplaćuje godišnje.',
  'From the renewal on {date} the subscription is billed monthly.':
    'Od obnove {date} pretplata se naplaćuje mesečno.',
  'The price is the plan’s price for that cycle unless the operator agrees another.':
    'Cena je cena plana za taj ciklus, osim ako se operater ne dogovori drugačije.',
  'The service operator lifts the suspension: new staff accounts can be added again.':
    'Operater usluge ukida suspenziju: ponovo se mogu dodavati novi nalozi osoblja.',
  'The scheduled cancellation is withdrawn and the subscription continues.':
    'Zakazano otkazivanje se povlači i pretplata se nastavlja.',
  'Note to the service operator': 'Beleška za operatera usluge',
  // The operator's queue and decisions.
  'Change requests from directors': 'Zahtevi direktora za promene',
  'Waiting for a decision': 'Čeka odluku',
  'Oldest request': 'Najstariji zahtev',
  'Decided by {name} on {date}': 'Odlučio/la {name}, {date}',
  'Approve the request': 'Odobrite zahtev',
  'Decline the request': 'Odbijte zahtev',
  'The number of staff accounts changes now; the price stays as agreed.':
    'Broj naloga osoblja se menja odmah; cena ostaje kako je dogovoreno.',
  'The plan changes now, with its catalogue price and seat limit.':
    'Plan se menja odmah, sa svojom kataloškom cenom i ograničenjem mesta.',
  'The new billing cycle starts with the renewal (during a trial, at once), at the plan’s price for that cycle.':
    'Novi ciklus naplate počinje obnovom (tokom probnog perioda odmah), po ceni plana za taj ciklus.',
  'The subscription is cancelled at the end of the period. The director’s note is the reason in the history unless you write one.':
    'Pretplata se otkazuje na kraju perioda. Beleška direktora je razlog u istoriji, osim ako ne napišete svoj.',
  'A suspended subscription is reactivated; otherwise the scheduled cancellation is withdrawn.':
    'Suspendovana pretplata se ponovo aktivira; u suprotnom se povlači zakazano otkazivanje.',
  'It is applied with the same rules, history and audit as your own changes. The directors are notified.':
    'Primenjuje se po istim pravilima, sa istom istorijom i revizijom kao vaše promene. Direktori se obaveštavaju.',
  'Nothing changes. The directors are notified and read your reason.':
    'Ništa se ne menja. Direktori se obaveštavaju i čitaju vaš razlog.',
  'Shown to the facility’s directors.': 'Prikazuje se direktorima ustanove.',
  // Answers of the server, shown as they come.
  'Your facility has no subscription yet. Contact the service operator.':
    'Vaša ustanova još nema pretplatu. Obratite se operateru usluge.',
  'A request of this kind is already waiting for the service operator. Withdraw it to ask again.':
    'Zahtev ove vrste već čeka operatera usluge. Povucite ga da biste ponovo zatražili.',
  'The subscription has ended, so it can no longer be changed.':
    'Pretplata je završena, pa se više ne može menjati.',
  'The requested plan is no longer offered.': 'Traženi plan se više ne nudi.',
  'The subscription is already on the requested plan.': 'Pretplata je već na traženom planu.',
  'The subscription already has no limit on staff accounts.':
    'Pretplata već nema ograničenje naloga osoblja.',
  'The subscription already has at least the requested number of staff accounts.':
    'Pretplata već ima najmanje traženi broj naloga osoblja.',
  'A cancellation is scheduled, so the subscription does not renew with another billing cycle.':
    'Zakazano je otkazivanje, pa se pretplata ne obnavlja sa drugim ciklusom naplate.',
  'The subscription already renews with the requested billing cycle.':
    'Pretplata se već obnavlja sa traženim ciklusom naplate.',
  'A suspended subscription cannot be cancelled at the end of the period. Contact the service operator.':
    'Suspendovana pretplata ne može da se otkaže na kraju perioda. Obratite se operateru usluge.',
  'The cancellation date has passed: the subscription ends as scheduled and cannot be reactivated.':
    'Datum otkazivanja je prošao: pretplata se završava kako je zakazano i ne može ponovo da se aktivira.',
  'The subscription is neither suspended nor cancelled at the end of the period, so there is nothing to reactivate.':
    'Pretplata nije ni suspendovana ni otkazana za kraj perioda, pa nema šta ponovo da se aktivira.',
  'This request was withdrawn.': 'Ovaj zahtev je povučen.',
  'This request has already been decided.': 'O ovom zahtevu je već odlučeno.',
  'Change request not found': 'Zahtev za promenu nije pronađen',
  // Readiness and "Getting started".
  'Invite a director': 'Pozovite direktora',
  'A director activates the account': 'Direktor aktivira nalog',
  'A director turns on two-step sign-in': 'Direktor uključuje prijavu u dva koraka',
  'Complete the billing details': 'Dopunite podatke za fakturisanje',
  'Accept the agreements': 'Prihvatite ugovore',
  'Invite staff and have them activate their accounts':
    'Pozovite osoblje i neka aktiviraju svoje naloge',
  'Staff sign in at least once a week': 'Osoblje se prijavljuje bar jednom nedeljno',
  '{count} active, {target} needed': '{count} aktivno, potrebno {target}',
  '{count} not activated yet': '{count} još nije aktivirano',
  'Missing: {fields}': 'Nedostaje: {fields}',
  'Still to accept: {agreements}': 'Još treba prihvatiti: {agreements}',
  'No staff member has signed in yet': 'Nijedan član osoblja se još nije prijavio',
  'Done|readiness step': 'Urađeno',
  'Not done yet|readiness step': 'Još nije urađeno',
  'Last staff sign-in {date}': 'Poslednja prijava osoblja {date}',
  'Ready|readiness': 'Spremno',
  '{percent} ready|readiness': '{percent} spremno',
  Readiness: 'Spremnost',
  'From accounts only: billing details and agreements are asked of customers. Never from clinical data, and it never blocks anything.':
    'Samo iz naloga: podaci za fakturisanje i ugovori traže se od korisnika usluge. Nikada iz kliničkih podataka, i nikada ništa ne blokira.',
  'From accounts and the contract only, never from clinical data. It never blocks anything; the facility’s directors see the same steps under “Getting started”.':
    'Samo iz naloga i ugovora, nikada iz kliničkih podataka. Nikada ništa ne blokira; direktori ustanove vide iste korake pod „Prvi koraci”.',
  'Trial ending, not ready': 'Probni period ističe, još nije spremno',
  'Trials that end within 14 days while the facility has not finished getting started. Readiness counts accounts and the contract only; it never blocks anything.':
    'Probni periodi koji ističu za 14 dana dok ustanova nije završila prve korake. Spremnost broji samo naloge i ugovor; nikada ništa ne blokira.',
  'Still open': 'Još otvoreno',
  'Getting started': 'Prvi koraci',
  'What a facility does to start working in Pacient. This list disappears once every step is done; nothing is blocked meanwhile.':
    'Šta ustanova radi da bi počela da radi u Pacientu. Ova lista nestaje kada se svi koraci završe; u međuvremenu ništa nije blokirano.',
  'Turn on two-step sign-in': 'Uključite prijavu u dva koraka',
  'Send the billing details to the service operator':
    'Pošaljite podatke za fakturisanje operateru usluge',
  'Invite staff': 'Pozovite osoblje',
  'See when staff last signed in': 'Pogledajte kada se osoblje poslednji put prijavilo',
};
