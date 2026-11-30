/**
 * Albanian (sq) translations for directors' change requests to the subscription, the operator's queue and a new customer's readiness ("Getting started"), keyed by the English source text. Keep {placeholders}.
 * Round 3, builder C1.
 */
export const changerequests: Record<string, string> = {
  // Kinds and states of a request.
  'More staff accounts|change request': 'Më shumë llogari të stafit',
  'Another plan|change request': 'Plan tjetër',
  'Billing cycle|change request': 'Cikli i faturimit',
  'Cancel at the end of the period|change request': 'Anulim në fund të periudhës',
  'Reactivate|change request': 'Riaktivizim',
  'Waiting for the operator|change request': 'Në pritje të operatorit',
  'Approved|change request': 'Miratuar',
  'Declined|change request': 'Refuzuar',
  'Withdrawn|change request': 'Tërhequr',
  'Closed|change request': 'Mbyllur',
  'Closed by the system on {date}': 'Mbyllur nga sistemi më {date}',
  'Lift the suspension': 'Heqja e pezullimit',
  'Withdraw the scheduled cancellation': 'Tërheqja e anulimit të planifikuar',
  // The system's note of a closed request (stored in English, shown translated).
  'Closed without a decision: the subscription it was asked for has ended.':
    'Mbyllur pa vendim: abonimi për të cilin u kërkua ka përfunduar.',
  'Closed without a decision: a new subscription was started in place of the one it was asked for. Ask again if the change is still needed.':
    'Mbyllur pa vendim: në vend të abonimit për të cilin u kërkua filloi një abonim i ri. Kërkojeni sërish nëse ndryshimi nevojitet ende.',
  'Closed without a decision: the end of the service for your facility is agreed. Contact the service operator about any change.':
    'Mbyllur pa vendim: përfundimi i shërbimit për institucionin tuaj është rënë dakord. Për çdo ndryshim kontaktoni operatorin e shërbimit.',
  'Closed without a decision: the service operator has changed this part of the subscription directly since. Ask again if a change is still needed.':
    'Mbyllur pa vendim: operatori i shërbimit e ka ndryshuar që atëherë drejtpërdrejt këtë pjesë të abonimit. Kërkojeni sërish nëse nevojitet ende një ndryshim.',
  '{count} staff accounts in total': '{count} llogari të stafit gjithsej',
  'Billed yearly from the renewal': 'Faturim vjetor nga rinovimi',
  'Billed monthly from the renewal': 'Faturim mujor nga rinovimi',
  'The subscription ends with the current period': 'Abonimi përfundon me periudhën aktuale',
  // The director's "Request a change".
  'Request a change': 'Kërkoni një ndryshim',
  'The service operator decides on each request and you are notified of the decision. Nothing changes until then, and sign-in and clinical work are never affected.':
    'Operatori i shërbimit vendos për çdo kërkesë dhe ju njoftoheni për vendimin. Deri atëherë nuk ndryshon asgjë, dhe kyçja e puna klinike nuk preken kurrë.',
  'Your request was sent to the service operator.':
    'Kërkesa juaj iu dërgua operatorit të shërbimit.',
  '{request}: waiting for the service operator. Withdraw it to ask again.':
    '{request}: në pritje të operatorit të shërbimit. Tërhiqeni për ta kërkuar sërish.',
  'Request more seats': 'Kërkoni më shumë vende',
  'Change plan': 'Ndërroni planin',
  'Switch to yearly billing': 'Kaloni në faturim vjetor',
  'Switch to monthly billing': 'Kaloni në faturim mujor',
  'Cancel at the end of the period': 'Anuloni në fund të periudhës',
  'Plans to compare': 'Planet për krahasim',
  'Per month': 'Në muaj',
  'Per year': 'Në vit',
  'No longer offered': 'Nuk ofrohet më',
  'Yours: {seats}': 'Juaji: {seats}',
  'Your facility’s requests': 'Kërkesat e institucionit tuaj',
  'Asked by {name} on {date}': 'Kërkuar nga {name} më {date}',
  'The service operator, {date}': 'Operatori i shërbimit, {date}',
  'Withdrawn by {name} on {date}': 'Tërhequr nga {name} më {date}',
  'Staff accounts in total': 'Llogaritë e stafit gjithsej',
  'Now: {seats}. Ask for the total number your facility needs.':
    'Tani: {seats}. Kërkoni numrin e plotë që i nevojitet institucionit tuaj.',
  'Choose a plan': 'Zgjidhni një plan',
  'During the trial the billing cycle changes at once to yearly.':
    'Gjatë periudhës provuese cikli i faturimit kalon menjëherë në vjetor.',
  'During the trial the billing cycle changes at once to monthly.':
    'Gjatë periudhës provuese cikli i faturimit kalon menjëherë në mujor.',
  'From the renewal on {date} the subscription is billed yearly.':
    'Nga rinovimi më {date} abonimi faturohet çdo vit.',
  'From the renewal on {date} the subscription is billed monthly.':
    'Nga rinovimi më {date} abonimi faturohet çdo muaj.',
  'The price is the plan’s price for that cycle unless the operator agrees another.':
    'Çmimi është çmimi i planit për atë cikël, përveç nëse operatori pajtohet për një tjetër.',
  'The service operator lifts the suspension: new staff accounts can be added again.':
    'Operatori i shërbimit e heq pezullimin: mund të shtohen sërish llogari të reja të stafit.',
  'The scheduled cancellation is withdrawn and the subscription continues.':
    'Anulimi i planifikuar tërhiqet dhe abonimi vazhdon.',
  'Note to the service operator': 'Shënim për operatorin e shërbimit',
  // The operator's queue and decisions.
  'Change requests from directors': 'Kërkesat e drejtorëve për ndryshime',
  'Waiting for a decision': 'Në pritje të vendimit',
  'Oldest request': 'Kërkesa më e vjetër',
  'Decided by {name} on {date}': 'Vendosur nga {name} më {date}',
  'Approve the request': 'Miratoni kërkesën',
  'Decline the request': 'Refuzoni kërkesën',
  'The number of staff accounts changes now; the price stays as agreed.':
    'Numri i llogarive të stafit ndryshon tani; çmimi mbetet siç është rënë dakord.',
  'The plan changes now, with its catalogue price and seat limit; seats bought for the current plan no longer apply.':
    'Plani ndryshon tani, me çmimin e katalogut dhe kufirin e vendeve të tij; vendet e blera për planin aktual nuk vlejnë më.',
  'Staff accounts after the change: {limit}': 'Llogaritë e stafit pas ndryshimit: {limit}',
  '{count} staff accounts are active, more than the new plan allows. They all stay active; new staff accounts can be added again once fewer are active or more seats are agreed.':
    '{count} llogari të stafit janë aktive, më shumë se sa lejon plani i ri. Të gjitha mbeten aktive; llogari të reja të stafit mund të shtohen sërish kur të ketë më pak aktive ose kur të bihet dakord për më shumë vende.',
  'The new billing cycle starts with the renewal (during a trial, at once), at the plan’s price for that cycle.':
    'Cikli i ri i faturimit fillon me rinovimin (gjatë periudhës provuese, menjëherë), me çmimin e planit për atë cikël.',
  'The subscription is cancelled at the end of the period. The director’s note is the reason in the history unless you write one.':
    'Abonimi anulohet në fund të periudhës. Shënimi i drejtorit është arsyeja në historik, përveç nëse shkruani një tjetër.',
  'The suspension is lifted, as with your own Reactivate; a scheduled cancellation stays.':
    'Pezullimi hiqet, si me Riaktivizimin tuaj; një anulim i planifikuar mbetet.',
  'The scheduled cancellation is withdrawn: the subscription renews at the end of the period.':
    'Anulimi i planifikuar tërhiqet: abonimi rinovohet në fund të periudhës.',
  'It is applied with the same rules, history and audit as your own changes. The directors are notified.':
    'Zbatohet me të njëjtat rregulla, historik dhe auditim si ndryshimet tuaja. Drejtorët njoftohen.',
  'Nothing changes. The directors are notified and read your reason.':
    'Nuk ndryshon asgjë. Drejtorët njoftohen dhe e lexojnë arsyen tuaj.',
  'Shown to the facility’s directors.': 'U shfaqet drejtorëve të institucionit.',
  // Answers of the server, shown as they come.
  'Your facility has no subscription yet. Contact the service operator.':
    'Institucioni juaj nuk ka ende abonim. Kontaktoni operatorin e shërbimit.',
  'A request of this kind is already waiting for the service operator. Withdraw it to ask again.':
    'Një kërkesë e këtij lloji është tashmë në pritje të operatorit të shërbimit. Tërhiqeni për ta kërkuar sërish.',
  'The subscription has ended, so it can no longer be changed.':
    'Abonimi ka përfunduar, prandaj nuk mund të ndryshohet më.',
  'The requested plan is no longer offered.': 'Plani i kërkuar nuk ofrohet më.',
  'The subscription is already on the requested plan.': 'Abonimi është tashmë në planin e kërkuar.',
  'The subscription already has no limit on staff accounts.':
    'Abonimi tashmë nuk ka kufi për llogaritë e stafit.',
  'The subscription already has at least the requested number of staff accounts.':
    'Abonimi ka tashmë të paktën numrin e kërkuar të llogarive të stafit.',
  'A cancellation is scheduled, so the subscription does not renew with another billing cycle.':
    'Është planifikuar një anulim, prandaj abonimi nuk rinovohet me cikël tjetër faturimi.',
  'The subscription already renews with the requested billing cycle.':
    'Abonimi rinovohet tashmë me ciklin e kërkuar të faturimit.',
  'A suspended subscription cannot be cancelled at the end of the period. Contact the service operator.':
    'Një abonim i pezulluar nuk mund të anulohet në fund të periudhës. Kontaktoni operatorin e shërbimit.',
  'The cancellation date has passed: the subscription ends as scheduled and cannot be reactivated.':
    'Data e anulimit ka kaluar: abonimi përfundon siç është planifikuar dhe nuk mund të riaktivizohet.',
  'The subscription is neither suspended nor cancelled at the end of the period, so there is nothing to reactivate.':
    'Abonimi as nuk është i pezulluar, as i anuluar për në fund të periudhës, prandaj nuk ka çfarë të riaktivizohet.',
  'This request was withdrawn.': 'Kjo kërkesë u tërhoq.',
  'This request has already been decided.': 'Për këtë kërkesë është vendosur tashmë.',
  'This request was closed without a decision.': 'Kjo kërkesë u mbyll pa vendim.',
  'Change request not found': 'Kërkesa për ndryshim nuk u gjet',
  'The end of the service for your facility is agreed, so its subscription is no longer changed on request. Contact the service operator.':
    'Përfundimi i shërbimit për institucionin tuaj është rënë dakord, prandaj abonimi i tij nuk ndryshohet më me kërkesë. Kontaktoni operatorin e shërbimit.',
  'Your facility has asked to end the service. Withdraw that request first to reactivate the subscription.':
    'Institucioni juaj ka kërkuar përfundimin e shërbimit. Për ta riaktivizuar abonimin, tërhiqeni më parë atë kërkesë.',
  'The suspension was lifted after the request, so there is nothing to reactivate.':
    'Pezullimi u hoq pas kërkesës, prandaj nuk ka çfarë të riaktivizohet.',
  'No cancellation is scheduled any more, so there is nothing to withdraw.':
    'Nuk ka më anulim të planifikuar, prandaj nuk ka çfarë të tërhiqet.',
  'The subscription was suspended after the request. Reactivate it first, then approve the request – or decline it.':
    'Abonimi u pezullua pas kërkesës. Riaktivizojeni më parë, pastaj miratoni kërkesën – ose refuzojeni.',
  'This request does not say whether it is to lift the suspension or to withdraw the cancellation. Decline it; the director can ask again.':
    'Kjo kërkesë nuk thotë nëse është për heqjen e pezullimit apo për tërheqjen e anulimit. Refuzojeni; drejtori mund ta kërkojë sërish.',
  'The end of the service is agreed for this facility. If it stays, withdraw the end of the service first.':
    'Përfundimi i shërbimit për këtë institucion është rënë dakord. Nëse ai mbetet, tërhiqeni më parë përfundimin e shërbimit.',
  // Readiness and "Getting started".
  'Invite a director': 'Ftoni një drejtor',
  'A director activates the account': 'Një drejtor aktivizon llogarinë',
  'A director turns on two-step sign-in': 'Një drejtor aktivizon verifikimin me dy hapa',
  'Complete the billing details': 'Plotësoni të dhënat e faturimit',
  'Accept the agreements': 'Pranoni marrëveshjet',
  'Invite staff and have them activate their accounts':
    'Ftoni stafin dhe kërkoni që t’i aktivizojnë llogaritë',
  'Staff sign in at least once a week': 'Stafi kyçet të paktën një herë në javë',
  '{count} active, {target} needed': '{count} aktivë, nevojiten {target}',
  '{count} not activated yet': '{count} ende pa aktivizuar',
  'Missing: {fields}': 'Mungojnë: {fields}',
  'Still to accept: {agreements}': 'Ende për t’u pranuar: {agreements}',
  'No staff member has signed in yet': 'Asnjë anëtar i stafit nuk është kyçur ende',
  'Done|readiness step': 'Kryer',
  'Not done yet|readiness step': 'Ende pa kryer',
  'Last staff sign-in {date}': 'Kyçja e fundit e stafit {date}',
  'Ready|readiness': 'Gati',
  '{percent} ready|readiness': '{percent} gati',
  Readiness: 'Gatishmëria',
  'From accounts only: billing details and agreements are asked of customers. Never from clinical data, and it never blocks anything.':
    'Vetëm nga llogaritë: të dhënat e faturimit dhe marrëveshjet u kërkohen klientëve. Kurrë nga të dhënat klinike, dhe nuk bllokon kurrë asgjë.',
  'From accounts and the contract only, never from clinical data. It never blocks anything; the facility’s directors see the same steps under “Getting started”.':
    'Vetëm nga llogaritë dhe kontrata, kurrë nga të dhënat klinike. Nuk bllokon kurrë asgjë; drejtorët e institucionit shohin të njëjtat hapa te “Si të filloni”.',
  'Trial ending, not ready': 'Periudha provuese po mbaron, ende jo gati',
  'Trials that end within 14 days while the facility has not finished getting started. Readiness counts accounts and the contract only; it never blocks anything.':
    'Periudhat provuese që mbarojnë brenda 14 ditëve ndërsa institucioni nuk e ka përfunduar fillimin. Gatishmëria numëron vetëm llogaritë dhe kontratën; nuk bllokon kurrë asgjë.',
  'Still open': 'Ende të hapura',
  'Getting started': 'Si të filloni',
  'What a facility does to start working in Pacient. This list disappears once every step is done; nothing is blocked meanwhile.':
    'Çfarë bën një institucion për të filluar punën në Pacient. Kjo listë zhduket sapo të kryhen të gjithë hapat; ndërkohë nuk bllokohet asgjë.',
  'Turn on two-step sign-in': 'Aktivizoni verifikimin me dy hapa',
  'Send the billing details to the service operator':
    'Dërgojini operatorit të shërbimit të dhënat e faturimit',
  'Invite staff': 'Ftoni stafin',
  'See when staff last signed in': 'Shihni kur u kyç stafi për herë të fundit',
};
