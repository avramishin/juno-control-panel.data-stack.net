import { Module } from "@nestjs/common";
import { AdminSessionModule } from "../auth/admin/admin-session.module";
import { PagesAdminController } from "./admin/pages.admin.controller";

/** Serves login and role-checked dashboard documents. */
@Module({ imports: [AdminSessionModule], controllers: [PagesAdminController] })
export class DashboardModule {}
