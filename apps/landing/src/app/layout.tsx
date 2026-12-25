import './global.css';

export const metadata = {
  title: 'OmniSync | Orders and stock across marketplaces',
  description: 'A portfolio project: warehouse software that syncs orders and stock with marketplaces. Try the dashboard demo with sample data.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
