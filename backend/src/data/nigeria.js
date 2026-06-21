// Nigeria states + LGAs for the LocalConnect buyer location flow.
// Full tappable LGA lists are provided for the platform's active market
// (South-East, South-South, Lagos, FCT). Other states are still selectable
// but the buyer types their area as free text (no LGA list).

export const STATES = [
  { id: 'abia',        title: 'Abia' },
  { id: 'imo',         title: 'Imo' },
  { id: 'anambra',     title: 'Anambra' },
  { id: 'enugu',       title: 'Enugu' },
  { id: 'ebonyi',      title: 'Ebonyi' },
  { id: 'rivers',      title: 'Rivers' },
  { id: 'akwa_ibom',   title: 'Akwa Ibom' },
  { id: 'cross_river', title: 'Cross River' },
  { id: 'delta',       title: 'Delta' },
  { id: 'lagos',       title: 'Lagos' },
  { id: 'fct',         title: 'Abuja (FCT)' },
  { id: 'other',       title: 'Other State' },
]

// Approximate state-capital coordinates [lat, lng] — used for vendor distance
// matching when the buyer does not share a live GPS pin.
export const STATE_CENTERS = {
  abia:        [5.5320, 7.4860],
  imo:         [5.4836, 7.0333],
  anambra:     [6.2107, 7.0747],
  enugu:       [6.4584, 7.5464],
  ebonyi:      [6.3249, 8.1137],
  rivers:      [4.8156, 7.0498],
  akwa_ibom:   [5.0377, 7.9128],
  cross_river: [4.9757, 8.3417],
  delta:       [6.1980, 6.7271],
  lagos:       [6.5244, 3.3792],
  fct:         [9.0765, 7.3986],
  other:       [5.0220, 7.4898], // fallback: Umuahia
}

export const LGAS_BY_STATE = {
  abia: [
    'Aba North', 'Aba South', 'Arochukwu', 'Bende', 'Ikwuano',
    'Isiala Ngwa North', 'Isiala Ngwa South', 'Isuikwuato', 'Obi Ngwa', 'Ohafia',
    'Osisioma', 'Ugwunagbo', 'Ukwa East', 'Ukwa West', 'Umuahia North',
    'Umuahia South', 'Umu Nneochi',
  ],
  imo: [
    'Aboh Mbaise', 'Ahiazu Mbaise', 'Ehime Mbano', 'Ezinihitte', 'Ideato North',
    'Ideato South', 'Ihitte/Uboma', 'Ikeduru', 'Isiala Mbano', 'Isu',
    'Mbaitoli', 'Ngor Okpala', 'Njaba', 'Nkwerre', 'Nwangele',
    'Obowo', 'Oguta', 'Ohaji/Egbema', 'Okigwe', 'Orlu',
    'Orsu', 'Oru East', 'Oru West', 'Owerri Municipal', 'Owerri North',
    'Owerri West', 'Unuimo',
  ],
  anambra: [
    'Aguata', 'Anambra East', 'Anambra West', 'Anaocha', 'Awka North',
    'Awka South', 'Ayamelum', 'Dunukofia', 'Ekwusigo', 'Idemili North',
    'Idemili South', 'Ihiala', 'Njikoka', 'Nnewi North', 'Nnewi South',
    'Ogbaru', 'Onitsha North', 'Onitsha South', 'Orumba North', 'Orumba South',
    'Oyi',
  ],
  enugu: [
    'Aninri', 'Awgu', 'Enugu East', 'Enugu North', 'Enugu South',
    'Ezeagu', 'Igbo Etiti', 'Igbo Eze North', 'Igbo Eze South', 'Isi Uzo',
    'Nkanu East', 'Nkanu West', 'Nsukka', 'Oji River', 'Udenu',
    'Udi', 'Uzo Uwani',
  ],
  ebonyi: [
    'Abakaliki', 'Afikpo North', 'Afikpo South', 'Ebonyi', 'Ezza North',
    'Ezza South', 'Ikwo', 'Ishielu', 'Ivo', 'Izzi',
    'Ohaozara', 'Ohaukwu', 'Onicha',
  ],
  rivers: [
    'Abua/Odual', 'Ahoada East', 'Ahoada West', 'Akuku-Toru', 'Andoni',
    'Asari-Toru', 'Bonny', 'Degema', 'Eleme', 'Emohua',
    'Etche', 'Gokana', 'Ikwerre', 'Khana', 'Obio/Akpor',
    'Ogba/Egbema/Ndoni', 'Ogu/Bolo', 'Okrika', 'Omuma', 'Opobo/Nkoro',
    'Oyigbo', 'Port Harcourt', 'Tai',
  ],
  akwa_ibom: [
    'Abak', 'Eastern Obolo', 'Eket', 'Esit Eket', 'Essien Udim',
    'Etim Ekpo', 'Etinan', 'Ibeno', 'Ibesikpo Asutan', 'Ibiono-Ibom',
    'Ika', 'Ikono', 'Ikot Abasi', 'Ikot Ekpene', 'Ini',
    'Itu', 'Mbo', 'Mkpat-Enin', 'Nsit-Atai', 'Nsit-Ibom',
    'Nsit-Ubium', 'Obot Akara', 'Okobo', 'Onna', 'Oron',
    'Oruk Anam', 'Udung-Uko', 'Ukanafun', 'Uruan', 'Urue-Offong/Oruko',
    'Uyo',
  ],
  cross_river: [
    'Abi', 'Akamkpa', 'Akpabuyo', 'Bakassi', 'Bekwarra',
    'Biase', 'Boki', 'Calabar Municipal', 'Calabar South', 'Etung',
    'Ikom', 'Obanliku', 'Obubra', 'Obudu', 'Odukpani',
    'Ogoja', 'Yakurr', 'Yala',
  ],
  delta: [
    'Aniocha North', 'Aniocha South', 'Bomadi', 'Burutu', 'Ethiope East',
    'Ethiope West', 'Ika North East', 'Ika South', 'Isoko North', 'Isoko South',
    'Ndokwa East', 'Ndokwa West', 'Okpe', 'Oshimili North', 'Oshimili South',
    'Patani', 'Sapele', 'Udu', 'Ughelli North', 'Ughelli South',
    'Ukwuani', 'Uvwie', 'Warri North', 'Warri South', 'Warri South West',
  ],
  lagos: [
    'Agege', 'Ajeromi-Ifelodun', 'Alimosho', 'Amuwo-Odofin', 'Apapa',
    'Badagry', 'Epe', 'Eti-Osa', 'Ibeju-Lekki', 'Ifako-Ijaiye',
    'Ikeja', 'Ikorodu', 'Kosofe', 'Lagos Island', 'Lagos Mainland',
    'Mushin', 'Ojo', 'Oshodi-Isolo', 'Shomolu', 'Surulere',
  ],
  fct: [
    'Abaji', 'Bwari', 'Gwagwalada', 'Kuje', 'Kwali', 'AMAC (Municipal)',
  ],
}

export function stateTitle(stateId) {
  return STATES.find(s => s.id === stateId)?.title || stateId
}
