/**
 * sections.js — elenco unico delle sezioni dell'app.
 * Usato dalla Home e dal pannello "Sezioni" della barra in basso:
 * per aggiungere una sezione basta aggiungerla qui.
 */
export const SECTION_GROUPS = [
  { title: 'Obiettivi', items: [
    { href: 'bucket-list.html', desc: 'I sogni da realizzare.', title: 'Bucket List', sub: 'sogni da realizzare', icon: 'sparkles', tone: 'sakura' },
    { href: 'direzione.html', desc: 'Valori, missione, aree di vita e goals.', title: 'Direction', sub: 'valori · goals', icon: 'pyramid', tone: 'sky' },
  ]},
  { title: 'Corpo', items: [
    { href: 'alimentazione.html', desc: 'Dieta, ricette e diario.', title: 'Diet', sub: 'dieta · ricette', icon: 'salad', tone: 'leaf' },
    { href: 'allenamento.html', desc: 'Schede e sessioni di ogni giorno.', title: 'Workout', sub: 'schede · sessioni', icon: 'dumbbell', tone: 'sky' },
    { href: 'calendario.html', desc: 'Tutto, giorno per giorno, e i grafici nel tempo.', title: 'Calendario', sub: 'grafici · record', icon: 'calendar', tone: 'leaf' },
    { href: 'salute.html', desc: 'Pressione, glicemia ed esami nel tempo.', title: 'Salute', sub: 'misure · esami', icon: 'heart', tone: 'sakura' },
  ]},
  { title: 'Mente e spirito', items: [
    { href: 'meditazione.html', desc: 'Pratica e presenza.', title: 'Connection', sub: 'pratica · presenza', icon: 'flower', tone: 'sakura' },
    { href: 'salute-mentale.html', desc: 'Emozioni, journal e la tua storia.', title: 'Mental Health', sub: 'emozioni · journal', icon: 'heart', tone: 'sakura' },
  ]},
  { title: 'Relazioni e mondo', items: [
    { href: 'armonia-sociale.html', desc: 'Le persone a cui tieni.', title: 'Armonia Sociale', sub: 'contatti', icon: 'users', tone: 'sky' },
    { href: 'contributo-al-mondo.html', desc: 'Il tuo impatto sul mondo.', title: 'Contributo al mondo', sub: 'impatto · significato', icon: 'globe', tone: 'leaf' },
  ]},
  { title: 'Soul Eater', items: [
    { href: 'passioni.html', desc: 'Ciò che ti accende.', title: 'Soul Eater', sub: 'tutte le passioni', icon: 'camera', tone: 'sand' },
    { href: 'libri-manga.html', desc: 'Cosa leggi, cosa vorrai leggere.', title: 'Libri e manga', sub: 'da leggere · letti', icon: 'book', tone: 'sand' },
    { href: 'film-anime.html', desc: 'Da vedere, visti, dove guardarli.', title: 'Film e serie', sub: 'anime', icon: 'film', tone: 'sky' },
    { href: 'musica.html', desc: 'Accordi, video e podcast.', title: 'Musica', sub: 'accordi · podcast', icon: 'music', tone: 'sakura' },
    { href: 'fotografia-viaggi.html', desc: 'Paesi, viaggi e foto.', title: 'Fotografia e viaggi', sub: 'paesi · viaggi · foto', icon: 'map', tone: 'leaf' },
    { href: 'giapponese.html', desc: 'L\'app Japanese con Raoul.', title: 'Giapponese', sub: 'Japanese con Raoul', icon: 'torii', tone: 'sakura' },
    { href: 'giochi.html', desc: 'Videogiochi e da tavolo.', title: 'Giochi', sub: 'game e GDR', icon: 'gamepad', tone: 'sky' },
    { href: 'finanza.html', desc: 'Conti e spese sotto controllo.', title: 'Finanza', sub: 'patrimonio', icon: 'wallet', tone: 'leaf' },
    { href: 'personal-brand.html', desc: 'Identità e presenza.', title: 'Personal brand', sub: 'identità · presenza', icon: 'shirt', tone: 'sand' },
  ]},
];
