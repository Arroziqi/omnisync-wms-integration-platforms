import './global.css';

export const metadata = {
  title: 'OmniSync dashboard',
  description:
    'Warehouse dashboard for orders, stock and marketplace listings. A portfolio project.',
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
