/**
 * Albanian (sq) translations for notices and maintenance windows, the service status when the API is down, and the privacy of operator data, keyed by the English source text. Keep {placeholders}.
 * Round 3, builder C2.
 */
export const notices: Record<string, string> = {
  Notices: 'Njoftimet',
  'Information, maintenance windows and incidents shown to every user.':
    'Informacione, dritaret e mirëmbajtjes dhe incidentet që u shfaqen të gjithë përdoruesve.',

  // The notices on every page, the sign-in page and the public pages.
  'Service disruption': 'Ndërprerje e shërbimit',
  'Maintenance in progress': 'Mirëmbajtje në vazhdim',
  'Planned maintenance from {start} to {end}':
    'Mirëmbajtje e planifikuar nga {start} deri më {end}',
  'Planned maintenance from {start}': 'Mirëmbajtje e planifikuar nga {start}',

  // When the API cannot be reached at sign-in.
  'The service is unavailable': 'Shërbimi nuk është në dispozicion',
  'Pacient cannot be reached at the moment. Try again in a few minutes.':
    'Pacient nuk mund të arrihet për momentin. Provoni përsëri pas disa minutash.',
  'Status of {date}': 'Gjendja më {date}',
  'Health facilities follow their downtime procedures meanwhile.':
    'Ndërkohë institucionet shëndetësore ndjekin procedurat e ndërprerjes.',
  'Try again': 'Provo përsëri',

  // Operator settings without the notice.
  'Company details, contacts and billing rules.':
    'Të dhënat e kompanisë, kontaktet dhe rregullat e faturimit.',
  'Who runs the service and the billing rules.':
    'Kush e ofron shërbimin dhe rregullat e faturimit.',

  // The administrator's Notices page.
  'Planned maintenance': 'Mirëmbajtje e planifikuar',
  'Information, maintenance windows and incidents for every user – at the top of every page, on the sign-in page and on the public pages.':
    'Informacione, dritaret e mirëmbajtjes dhe incidentet për të gjithë përdoruesit – në krye të çdo faqeje, në faqen e hyrjes dhe në faqet publike.',
  'Showing now': 'Të shfaqura tani',
  'No notice is showing.': 'Nuk shfaqet asnjë njoftim.',
  'Starting later': 'Fillojnë më vonë',
  'No notice is planned.': 'Nuk është planifikuar asnjë njoftim.',
  'Publish a notice': 'Publiko një njoftim',
  'Shown as': 'Shfaqet si',
  'Starts at': 'Fillon më',
  'Leave empty to show it now.': 'Lëreni bosh që të shfaqet tani.',
  'Ends at': 'Mbaron më',
  'Leave empty to show it until you withdraw it.': 'Lëreni bosh që të shfaqet derisa ta tërhiqni.',
  'An announced maintenance window is the moment for facilities to follow their downtime procedures: publish it at least a day ahead, with its start and end, and tell the directors by e-mail.':
    'Një dritare e njoftuar e mirëmbajtjes është momenti kur institucionet ndjekin procedurat e ndërprerjes: publikojeni të paktën një ditë përpara, me fillimin dhe mbarimin, dhe njoftoni drejtorët me e-mail.',
  'Text in Albanian': 'Teksti në shqip',
  'Required. Shown to everyone whose language has no text of its own.':
    'I detyrueshëm. U shfaqet të gjithë atyre, gjuha e të cilëve nuk ka tekst të vetin.',
  'Text in Serbian': 'Teksti në serbisht',
  'Optional: without it, readers in Serbian see the Albanian text.':
    'Opsional: pa të, lexuesit në serbisht shohin tekstin shqip.',
  'Text in English': 'Teksti në anglisht',
  'Optional: without it, readers in English see the Albanian text.':
    'Opsional: pa të, lexuesit në anglisht shohin tekstin shqip.',
  'Also tell the directors and the Ministry by e-mail':
    'Njoftoni edhe drejtorët dhe Ministrinë me e-mail',
  'An important notification in each person’s language, in the app and by e-mail. For maintenance, a reminder follows an hour before it starts.':
    'Një njoftim i rëndësishëm në gjuhën e secilit, në aplikacion dhe me e-mail. Për mirëmbajtjen, një kujtesë vjen një orë para se të fillojë.',
  '{count} director or Ministry account was told.':
    '{count} llogari e drejtorit ose e Ministrisë u njoftua.',
  '{count} director and Ministry accounts were told.':
    '{count} llogari të drejtorëve dhe të Ministrisë u njoftuan.',
  'From {start} to {end}': 'Nga {start} deri më {end}',
  'From {start}, until it is withdrawn': 'Nga {start}, derisa të tërhiqet',
  'Not written: the Albanian text is shown': 'I pashkruar: shfaqet teksti shqip',
  'Published by {name} on {date}': 'Publikuar nga {name} më {date}',
  'Copied from the operator settings on {date}': 'Kopjuar nga cilësimet e operatorit më {date}',
  'Directors and the Ministry were told by e-mail': 'Drejtorët dhe Ministria u njoftuan me e-mail',
  'Reminder sent on {date}': 'Kujtesa u dërgua më {date}',
  'Past notices': 'Njoftimet e kaluara',
  'No past notices yet': 'Ende nuk ka njoftime të kaluara',
  'Withdrawn by {name} on {date}': 'Tërhequr nga {name} më {date}',
  'Withdraw this notice?': 'Ta tërhiqni këtë njoftim?',
  'It disappears at once for everyone, and no reminder is sent. A published notice cannot be changed: to correct it, withdraw it and publish a new one.':
    'Zhduket menjëherë për të gjithë dhe nuk dërgohet asnjë kujtesë. Një njoftim i publikuar nuk mund të ndryshohet: për ta korrigjuar, tërhiqeni dhe publikoni një të ri.',

  // What the server answers on the Notices page (shown through ErrorAlert).
  'Enter the text in Albanian': 'Shkruani tekstin në shqip',
  'The end must be in the future': 'Mbarimi duhet të jetë në të ardhmen',
  'Notice not found': 'Njoftimi nuk u gjet',
  'This notice was already withdrawn': 'Ky njoftim është tërhequr tashmë',
  'This notice has already ended': 'Ky njoftim ka mbaruar tashmë',

  // Retention categories of the operator's own records (Data protection › Retention).
  'IP address and browser recorded with acceptances of the terms, the privacy notice and the facility agreements (the acceptance itself remains as proof)':
    'Adresa IP dhe shfletuesi të regjistruar me pranimet e kushteve, të njoftimit të privatësisë dhe të marrëveshjeve të institucioneve (vetë pranimi mbetet si dëshmi)',
  'Subject and messages of requests to the operator resolved long ago (the reference, category and dates remain)':
    'Tema dhe mesazhet e kërkesave drejtuar operatorit, të zgjidhura shumë kohë më parë (referenca, kategoria dhe datat mbeten)',
};
