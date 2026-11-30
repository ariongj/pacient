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
  'Closed|change request': 'Zatvoreno',
  'Closed by the system on {date}': 'Zatvorio sistem, {date}',
  'Lift the suspension': 'Ukidanje suspenzije',
  'Withdraw the scheduled cancellation': 'Povlačenje zakazanog otkazivanja',
  // The system's note of a closed request (stored in English, shown translated).
  'Closed without a decision: the subscription it was asked for has ended.':
    'Zatvoreno bez odluke: pretplata na koju se zahtev odnosio je završena.',
  'Closed without a decision: a new subscription was started in place of the one it was asked for. Ask again if the change is still needed.':
    'Zatvoreno bez odluke: umesto pretplate na koju se zahtev odnosio započeta je nova pretplata. Zatražite ponovo ako je promena i dalje potrebna.',
  'Closed without a decision: the end of the service for your facility is agreed. Contact the service operator about any change.':
    'Zatvoreno bez odluke: završetak usluge za vašu ustanovu je dogovoren. Za svaku promenu obratite se operateru usluge.',
  'Closed without a decision: the service operator has changed this part of the subscription directly since. Ask again if a change is still needed.':
    'Zatvoreno bez odluke: operater usluge je u međuvremenu neposredno promenio ovaj deo pretplate. Zatražite ponovo ako je promena i dalje potrebna.',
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
  'The plan changes now, with its catalogue price and seat limit; seats bought for the current plan no longer apply.':
    'Plan se menja odmah, sa svojom kataloškom cenom i ograničenjem mesta; mesta kupljena za trenutni plan više ne važe.',
  'Staff accounts after the change: {limit}': 'Nalozi osoblja posle promene: {limit}',
  '{count} staff accounts are active, more than the new plan allows. They all stay active; new staff accounts can be added again once fewer are active or more seats are agreed.':
    'Aktivnih naloga osoblja: {count}, više nego što novi plan dozvoljava. Svi ostaju aktivni; novi nalozi osoblja mogu ponovo da se dodaju kada ih bude manje aktivnih ili kada se dogovori više mesta.',
  'The new billing cycle starts with the renewal (during a trial, at once), at the plan’s price for that cycle.':
    'Novi ciklus naplate počinje obnovom (tokom probnog perioda odmah), po ceni plana za taj ciklus.',
  'The subscription is cancelled at the end of the period. The director’s note is the reason in the history unless you write one.':
    'Pretplata se otkazuje na kraju perioda. Beleška direktora je razlog u istoriji, osim ako ne napišete svoj.',
  'The suspension is lifted, as with your own Reactivate; a scheduled cancellation stays.':
    'Suspenzija se ukida, kao kod vašeg ponovnog aktiviranja; zakazano otkazivanje ostaje.',
  'The scheduled cancellation is withdrawn: the subscription renews at the end of the period.':
    'Zakazano otkazivanje se povlači: pretplata se obnavlja na kraju perioda.',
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
  'This request was closed without a decision.': 'Ovaj zahtev je zatvoren bez odluke.',
  'Change request not found': 'Zahtev za promenu nije pronađen',
  'The end of the service for your facility is agreed, so its subscription is no longer changed on request. Contact the service operator.':
    'Završetak usluge za vašu ustanovu je dogovoren, pa se njena pretplata više ne menja na zahtev. Obratite se operateru usluge.',
  'Your facility has asked to end the service. Withdraw that request first to reactivate the subscription.':
    'Vaša ustanova je zatražila završetak usluge. Da biste ponovo aktivirali pretplatu, najpre povucite taj zahtev.',
  'The suspension was lifted after the request, so there is nothing to reactivate.':
    'Suspenzija je ukinuta posle zahteva, pa nema šta ponovo da se aktivira.',
  'No cancellation is scheduled any more, so there is nothing to withdraw.':
    'Otkazivanje više nije zakazano, pa nema šta da se povuče.',
  'The subscription was suspended after the request. Reactivate it first, then approve the request – or decline it.':
    'Pretplata je suspendovana posle zahteva. Najpre je ponovo aktivirajte, pa odobrite zahtev – ili ga odbijte.',
  'This request does not say whether it is to lift the suspension or to withdraw the cancellation. Decline it; the director can ask again.':
    'Ovaj zahtev ne navodi da li se odnosi na ukidanje suspenzije ili na povlačenje otkazivanja. Odbijte ga; direktor može ponovo da zatraži.',
  'The end of the service is agreed for this facility. If it stays, withdraw the end of the service first.':
    'Završetak usluge za ovu ustanovu je dogovoren. Ako ustanova ostaje, najpre povucite završetak usluge.',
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
