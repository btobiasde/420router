import DashboardLayout from "@/shared/components/layouts/DashboardLayout";

export const metadata = {
  title: "420router",
  robots: { index: false, follow: false },
};

export default function DashboardRootLayout({ children }) {
  return <DashboardLayout>{children}</DashboardLayout>;
}

