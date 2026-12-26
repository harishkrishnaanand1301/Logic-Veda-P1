CREATE TYPE "AreaType" AS ENUM ('OPEN', 'AC');

CREATE TYPE "Role" AS ENUM ('ADMIN', 'SHIFT_MANAGER', 'CAPTAIN', 'CASHIER', 'KITCHEN', 'VIEWER');

CREATE TYPE "Channel" AS ENUM ('COUNTER', 'CAPTAIN', 'TABLE_QR', 'ORDER_DESK');

CREATE TABLE "Company" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Outlet" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  CONSTRAINT "Outlet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DiningTable" (
  "id" TEXT NOT NULL,
  "outletId" TEXT NOT NULL,
  "areaType" "AreaType" NOT NULL,
  "tableNumber" INTEGER NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "DiningTable_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "User" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "outletId" TEXT,
  "name" TEXT NOT NULL,
  "loginId" TEXT NOT NULL,
  "credentialHash" TEXT NOT NULL,
  "role" "Role" NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "failedAttempts" INTEGER NOT NULL DEFAULT 0,
  "lockedUntil" TIMESTAMP(3),
  CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Station" (
  "id" TEXT NOT NULL,
  "outletId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  CONSTRAINT "Station_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MenuCategory" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "nameEn" TEXT NOT NULL,
  CONSTRAINT "MenuCategory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MenuItem" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "nameEn" TEXT,
  "nameHi" TEXT,
  "categoryId" TEXT NOT NULL,
  "stationCode" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "isMrp" BOOLEAN NOT NULL DEFAULT false,
  "mrpPaise" INTEGER,
  CONSTRAINT "MenuItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MenuPortion" (
  "id" TEXT NOT NULL,
  "menuItemId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  CONSTRAINT "MenuPortion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PortionRate" (
  "portionId" TEXT NOT NULL,
  "areaType" "AreaType" NOT NULL,
  "ratePaise" INTEGER NOT NULL,
  CONSTRAINT "PortionRate_pkey" PRIMARY KEY ("portionId", "areaType")
);

CREATE TABLE "OutletRateOverride" (
  "outletId" TEXT NOT NULL,
  "portionId" TEXT NOT NULL,
  "areaType" "AreaType" NOT NULL,
  "ratePaise" INTEGER NOT NULL,
  CONSTRAINT "OutletRateOverride_pkey" PRIMARY KEY ("outletId", "portionId", "areaType")
);

CREATE TABLE "PricingRule" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "outletId" TEXT NOT NULL,
  "areaType" "AreaType" NOT NULL,
  "categoryId" TEXT NOT NULL,
  "amountPaise" INTEGER NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "PricingRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MenuAvailability" (
  "outletId" TEXT NOT NULL,
  "menuItemId" TEXT NOT NULL,
  "available" BOOLEAN NOT NULL,
  CONSTRAINT "MenuAvailability_pkey" PRIMARY KEY ("outletId", "menuItemId")
);

CREATE TABLE "Order" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "outletId" TEXT NOT NULL,
  "tableId" TEXT,
  "channel" "Channel" NOT NULL,
  "takenById" TEXT,
  "orderNumber" TEXT NOT NULL,
  "clientOrderId" TEXT NOT NULL,
  "localSeq" INTEGER,
  "takenAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'PLACED',
  "totalPaise" INTEGER NOT NULL,
  CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrderItem" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "lineNo" INTEGER NOT NULL,
  "menuItemId" TEXT NOT NULL,
  "portionId" TEXT NOT NULL,
  "nameSnapshot" TEXT NOT NULL,
  "portionSnapshot" TEXT NOT NULL,
  "qty" INTEGER NOT NULL,
  "ratePaise" INTEGER NOT NULL,
  "surchargePaise" INTEGER NOT NULL,
  "lineTotalPaise" INTEGER NOT NULL,
  "note" TEXT,
  "checkAvailability" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "KitchenTicket" (
  "id" TEXT NOT NULL,
  "orderItemId" TEXT NOT NULL,
  "outletId" TEXT NOT NULL,
  "stationId" TEXT NOT NULL,
  "sequenceNo" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'WAITING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "KitchenTicket_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DailyCounter" (
  "key" TEXT NOT NULL,
  "value" INTEGER NOT NULL,
  CONSTRAINT "DailyCounter_pkey" PRIMARY KEY ("key")
);

CREATE UNIQUE INDEX "Outlet_companyId_code_key" ON "Outlet"("companyId", "code");

CREATE UNIQUE INDEX "DiningTable_outletId_tableNumber_key" ON "DiningTable"("outletId", "tableNumber");

CREATE UNIQUE INDEX "User_loginId_key" ON "User"("loginId");

CREATE UNIQUE INDEX "Station_outletId_code_key" ON "Station"("outletId", "code");

CREATE UNIQUE INDEX "MenuCategory_companyId_nameEn_key" ON "MenuCategory"("companyId", "nameEn");

CREATE UNIQUE INDEX "MenuItem_companyId_code_key" ON "MenuItem"("companyId", "code");

CREATE UNIQUE INDEX "Order_outletId_clientOrderId_key" ON "Order"("outletId", "clientOrderId");

CREATE UNIQUE INDEX "Order_outletId_orderNumber_key" ON "Order"("outletId", "orderNumber");

CREATE INDEX "KitchenTicket_outletId_stationId_status_sequenceNo_idx" ON "KitchenTicket"("outletId", "stationId", "status", "sequenceNo");

ALTER TABLE "MenuPortion" ADD CONSTRAINT "MenuPortion_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PortionRate" ADD CONSTRAINT "PortionRate_portionId_fkey" FOREIGN KEY ("portionId") REFERENCES "MenuPortion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "OutletRateOverride" ADD CONSTRAINT "OutletRateOverride_portionId_fkey" FOREIGN KEY ("portionId") REFERENCES "MenuPortion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "KitchenTicket" ADD CONSTRAINT "KitchenTicket_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
