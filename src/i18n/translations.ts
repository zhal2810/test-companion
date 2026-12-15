// src/i18n/translations.ts
export type Language = 'id' | 'en';

export const translations = {
  id: {
    // Navigation & Tabs
    nav_home: 'Beranda',
    nav_me: 'Saya',
    nav_state: 'Negara',
    nav_market: 'Bursa',
    nav_tools: 'Tools',

    // Subtabs: Saya
    sub_me_profile: 'Profil',
    sub_me_transactions: 'Transaksi',
    sub_me_factory: 'Pabrik',
    sub_me_census: 'Sensus Pribadi',
    sub_me_settings: 'Pengaturan',

    // Subtabs: Negara
    sub_state_cashflow: 'Kas & Pajak',
    sub_state_countries: 'Daftar 181 Negara',
    sub_state_war: 'Perang & Bounty',
    sub_state_ops: 'Operasional',

    // Subtabs: Bursa
    sub_market_bursa: 'Bursa & Candlestick',
    sub_market_activity: 'Activity',
    sub_market_orderbook: 'Order Book',
    sub_market_history: 'Riwayat Trading',
    sub_market_fifo: 'Kalkulator FIFO',

    // Subtabs: Tools
    sub_tools_factories: 'Pabrik & Perusahaan',
    sub_tools_companies: 'Semua Company',
    sub_tools_roster: 'Roster Pekerja',
    sub_tools_regions: 'Lokasi Mu',
    sub_tools_war: 'Pertempuran Live',
    sub_tools_optimizer: 'Skill & Optimizer',
    sub_tools_league: 'Liga Mingguan',
    sub_tools_news: 'Berita & Event',

    // Header & Global
    server_time: 'Jam Server (UTC)',
    local_time: 'Jam Lokal',
    connect_account: 'Hubungkan Akun',
    connected: 'Terhubung',
    disconnected: 'Belum Terhubung',
    search: 'Cari...',
    loading: 'Memuat data...',
    refresh: 'Perbarui',
    save: 'Simpan',
    reset: 'Reset',
    close: 'Tutup',
    cancel: 'Batal',
    total: 'Total',
    status: 'Status',
    income: 'Pemasukan',
    spending: 'Pengeluaran',
    net_profit: 'Laba Bersih',
    profit: 'Profit',
    loss: 'Rugi',
    day: 'Hari',
    week: 'Minggu',
    month: 'Bulan',
    all: 'Semua',
    filter: 'Filter',

    // On-Demand Trading
    ondemand_search_title: 'Pencarian Riwayat Trading (On-Demand)',
    ondemand_search_desc: 'Data trading diambil saat dicari dan otomatis kedaluwarsa setelah 30 hari untuk efisiensi database.',
    search_by_user_or_item: 'Masukkan ID User atau Kode Barang...',
    search_btn: 'Cari Riwayat',
    retention_notice: 'Kebijakan Retensi: Riwayat > 30 hari otomatis dihapus.',
  },
  en: {
    // Navigation & Tabs
    nav_home: 'Home',
    nav_me: 'Me',
    nav_state: 'Country',
    nav_market: 'Market',
    nav_tools: 'Tools',

    // Subtabs: Me
    sub_me_profile: 'Profile',
    sub_me_transactions: 'Transactions',
    sub_me_factory: 'Factory',
    sub_me_census: 'Personal Census',
    sub_me_settings: 'Settings',

    // Subtabs: State
    sub_state_cashflow: 'Treasury & Taxes',
    sub_state_countries: '181 Countries',
    sub_state_war: 'War & Bounties',
    sub_state_ops: 'Operations',

    // Subtabs: Market
    sub_market_bursa: 'Exchange & Candles',
    sub_market_activity: 'Activity',
    sub_market_orderbook: 'Order Book',
    sub_market_history: 'Trading History',
    sub_market_fifo: 'FIFO Calculator',

    // Subtabs: Tools
    sub_tools_factories: 'Factories & Companies',
    sub_tools_companies: 'All Companies',
    sub_tools_roster: 'Active Workers',
    sub_tools_regions: 'Your Location',
    sub_tools_war: 'Live Battles',
    sub_tools_optimizer: 'Skill & Optimizer',
    sub_tools_league: 'Weekly League',
    sub_tools_news: 'News & Events',

    // Header & Global
    server_time: 'Server Time (UTC)',
    local_time: 'Local Time',
    connect_account: 'Connect Account',
    connected: 'Connected',
    disconnected: 'Disconnected',
    search: 'Search...',
    loading: 'Loading data...',
    refresh: 'Refresh',
    save: 'Save',
    reset: 'Reset',
    close: 'Close',
    cancel: 'Cancel',
    total: 'Total',
    status: 'Status',
    income: 'Income',
    spending: 'Spending',
    net_profit: 'Net Profit',
    profit: 'Profit',
    loss: 'Loss',
    day: 'Day',
    week: 'Week',
    month: 'Month',
    all: 'All',
    filter: 'Filter',

    // On-Demand Trading
    ondemand_search_title: 'Trading History Search (On-Demand)',
    ondemand_search_desc: 'Trading data is ingested on-demand and auto-expires after 30 days for database efficiency.',
    search_by_user_or_item: 'Enter User ID or Item Code...',
    search_btn: 'Search History',
    retention_notice: 'Retention Policy: History older than 30 days is automatically purged.',
  },
};
