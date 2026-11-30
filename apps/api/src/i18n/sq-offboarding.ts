/**
 * Albanian translations of server messages for ending a customer: the facility export, closing and the notice to the Ministry. English source texts are the keys.
 * Round 3, builder C4.
 */
export const sqOffboarding: Record<string, string> = {
  '{facility} asked to end the service': '{facility} kërkoi përfundimin e shërbimit',
  '{facility} withdrew its request to end the service':
    '{facility} e tërhoqi kërkesën për përfundimin e shërbimit',
  'A director of {facility} confirmed that the facility has its data and can be closed':
    'Një drejtor i {facility} konfirmoi se institucioni i ka të dhënat e veta dhe mund të mbyllet',
  'The end of the service for your facility is agreed for {date}':
    'Përfundimi i shërbimit për institucionin tuaj është rënë dakord për më {date}',
  'The export of your facility’s data is ready to download':
    'Eksporti i të dhënave të institucionit tuaj është gati për shkarkim',
  'The export of your facility’s data failed. Start it again on the End the service page; if it fails again, contact the operator.':
    'Eksporti i të dhënave të institucionit tuaj dështoi. Niseni përsëri në faqen Përfundoni shërbimin; nëse dështon përsëri, kontaktoni operatorin.',
  '{facility} has left the Pacient service. Its staff accounts are closed; its patients’ records stay in the national record.':
    '{facility} u largua nga shërbimi Pacient. Llogaritë e stafit të tij janë mbyllur; kartelat e pacientëve të tij mbeten në regjistrin kombëtar.',
  'The request to end the service was withdrawn: your facility stays with Pacient':
    'Kërkesa për përfundimin e shërbimit u tërhoq: institucioni juaj mbetet me Pacient',
  // The download link's page (shown by the API itself, also on a computer without the app).
  'Your facility’s export': 'Eksporti i institucionit tuaj',
  'This link downloads your facility’s export, encrypted to the facility’s own key. It works once: download it on the computer where the facility keeps its export.':
    'Kjo lidhje shkarkon eksportin e institucionit tuaj, të enkriptuar me çelësin e vetë institucionit. Funksionon një herë: shkarkojeni në kompjuterin ku institucioni e ruan eksportin e vet.',
  'Download the export': 'Shkarkoni eksportin',
  'The link works until {date}. After downloading, check that the SHA-256 of the file is the one shown on the End the service page.':
    'Lidhja funksionon deri më {date}. Pas shkarkimit, kontrolloni që SHA-256 i skedarit të jetë ai që shfaqet në faqen Përfundoni shërbimin.',
  'This download link is not valid: it was used, it expired or it never existed.':
    'Kjo lidhje shkarkimi nuk është e vlefshme: është përdorur, ka skaduar ose nuk ka ekzistuar kurrë.',
  'The export is no longer on the server. Start a new one.':
    'Eksporti nuk është më në server. Nisni një të ri.',
  'A director makes a new download link on the End the service page.':
    'Një drejtor krijon një lidhje të re shkarkimi në faqen Përfundoni shërbimin.',
};
