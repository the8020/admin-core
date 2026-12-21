import { localizedText as resolveMessage } from "/p/the8020/i18n/mod.ts";
import { msg as messageSymbol } from "/p/the8020/admin-core/i18n/messages.ts";
import { text as localizedText } from "/p/the8020/i18n/mod.ts";
import { msg } from "/p/the8020/admin-core/i18n/messages.ts";
import { listServices } from "/p/the8020/services/src/admin.ts";
import { packages as packageAdmin } from "/p/the8020/packages/src/admin.ts";
import { getSystemProfile } from "/p/the8020/system/profile.ts";
import { packageSync } from "./package-sync.ts";
import { packageRepair } from "./package-repair.ts";
import { packageInfo } from "/p/the8020/packages/types/package.ts";
import { programInfo } from "/p/the8020/packages/types/program.ts";
import {
  repositoryFields,
  sourceInfo,
} from "/p/the8020/packages/types/source.ts";
import {
  serviceId as serviceField,
  serviceInfo,
} from "/p/the8020/services/types/service.ts";
import { runtimeInfo } from "../types/runtime.ts";
import { ScreenFrame } from "./screen_frame.ts";
import {
  AdminCommandError,
  type PackageIndex,
  type PackageRepository,
} from "@the8020/kernel";
import {
  BACK_EVENT,
  callScreen,
  confirmAction,
  field,
  invokeProgram,
  presentModal,
  sendMessage,
  z,
} from "/p/the8020/uui/mod.ts";
import packageDetailLayout from "./layouts/package-detail.json" with {
  type: "json",
};
import packageListLayout from "./layouts/package-list.json" with {
  type: "json",
};
import packageAdvancedLayout from "./layouts/package-advanced.json" with {
  type: "json",
};
import { packageId as packageField } from "/p/the8020/packages/types/package.ts";
import { programId as programField } from "/p/the8020/packages/types/program.ts";
import type { PackageInspectResult, ServiceSummary } from "./contracts.ts";
import type { ScreenResult } from "./navigation.ts";
import { versionField, versionLabel } from "./package-transfer.ts";
import { packageDetailModel } from "./view.ts";
import {
  applyPackageUpdate,
  fetchPackageUpdate,
  type PackageUpdate,
  packageUpdateField,
  updateLabels,
} from "./package-updates.ts";

const PackageRow = z.object({
  canonicalName: packageField,
  valid: packageInfo.shape.valid,
  status: packageInfo.shape.status,
  updates: packageUpdateField,
  version: versionField,
  selected: z.boolean(),
});
const PackageList = z.object({ packages: z.array(PackageRow) });

const ServiceRow = z.object({
  navigation: z.string(),
  serviceId: serviceField,
  path: sourceInfo.shape.path,
  serviceType: serviceInfo.shape.serviceType,
  access: serviceInfo.shape.accessMode,
  entrypoint: sourceInfo.shape.entrypoint,
  valid: sourceInfo.shape.valid,
  description: serviceInfo.shape.description,
});
const ProgramRow = z.object({
  programId: programField,
  path: sourceInfo.shape.path,
  entrypoint: sourceInfo.shape.entrypoint,
  defaultLayout: programInfo.shape.defaultLayout,
  discoverable: programInfo.shape.discoverable,
  uui: programInfo.shape.uui,
  valid: sourceInfo.shape.valid,
  description: programInfo.shape.description,
});
const FileRow = z.object({
  path: sourceInfo.shape.path,
  type: sourceInfo.shape.type,
  size: sourceInfo.shape.size,
});
export function packageDetailSchema(
  repository: PackageRepository,
  canPersistSecret = true,
) {
  const git = repositoryFields(repository).shape;
  return z.object({
    packageId: field(packageField, {
      length: "long",
      readOnly: true,
    }),
    path: field(sourceInfo.shape.path, { length: "long", readOnly: true }),
    description: field(packageInfo.shape.description, {
      length: "long",
      readOnly: true,
    }),
    documentationUrl: field(packageInfo.shape.documentationUrl, {
      length: "long",
      readOnly: true,
    }),
    license: field(packageInfo.shape.license, {
      length: "short",
      readOnly: true,
    }),
    valid: field(packageInfo.shape.valid, { length: "short", readOnly: true }),
    serviceCount: field(packageInfo.shape.serviceCount, {
      length: "short",
      readOnly: true,
    }),
    programCount: field(packageInfo.shape.programCount, {
      length: "short",
      readOnly: true,
    }),
    fileCount: field(packageInfo.shape.fileCount, {
      length: "short",
      readOnly: true,
    }),
    validation: field(packageInfo.shape.validation, {
      length: "long",
      readOnly: true,
    }),
    inspection: field(packageInfo.shape.inspection, {
      length: "long",
      readOnly: true,
    }),
    repositoryStatus: field(sourceInfo.shape.repositoryStatus, {
      length: "short",
      readOnly: true,
    }),
    activationReady: field(sourceInfo.shape.activationReady, {
      length: "short",
      readOnly: true,
    }),
    clean: field(sourceInfo.shape.clean, { length: "short", readOnly: true }),
    branch: field(git.branch, {
      label: msg("packages.current_branch"),
      length: "long",
    }),
    head: field(git.commit, {
      label: msg("packages.current_commit"),
      length: "long",
    }),
    remoteName: field(sourceInfo.shape.remoteName, {
      length: "short",
      readOnly: !repository.activation_ready,
    }),
    remoteUrl: field(sourceInfo.shape.remoteUrl, {
      length: "long",
      readOnly: !repository.activation_ready,
    }),
    secretName: field(sourceInfo.shape.secretName, {
      length: "long",
      hidden: !canPersistSecret,
    }),
    services: z.array(ServiceRow),
    programs: z.array(ProgramRow),
    files: z.array(FileRow),
  });
}

export async function packageList(
  frame = new ScreenFrame(),
): Promise<ScreenResult> {
  const development = (await getSystemProfile()).role === "development";
  const state = frame.context({
    selected: new Set<string>(),
    updates: new Map<string, PackageUpdate>(),
  });
  while (true) {
    const indexes = await packageAdmin.index.list();
    const rows = indexes.map((item) => {
      const checked = state.updates.get(item.package_id);
      const tag = checked?.current === item.active_commit
        ? checked?.currentTag
        : checked?.target === item.active_commit
        ? checked?.targetTag
        : undefined;
      const status = checked?.target && checked.target === item.active_commit
        ? "current"
        : checked?.current && checked.current !== item.active_commit
        ? "unchecked"
        : checked?.state ?? "unchecked";
      return {
        canonicalName: item.package_id,
        valid: item.valid,
        status: item.error || item.validation_error ||
          (item.active_commit
            ? localizedText(msg("packages.ready"))
            : localizedText(msg("packages.needs_attention"))),
        version: versionLabel(item.active_commit, tag),
        updates: localizedText(updateLabels[status]),
        selected: state.selected.has(item.package_id),
      };
    });
    const model = frame.model({ packages: rows });
    const event = await callScreen({
      id: "core-admin-packages",
      title: msg("packages.packages"),
      schema: PackageList,
      model,
      description: development ? undefined : msg("packages.non_dev"),
      layout: development ? packageListLayout : {
        ...packageListLayout,
        root: {
          ...packageListLayout.root,
          // Test and production take packages from development via
          // Deployments; a package list would bypass it.
          toolbar: packageListLayout.root.toolbar.filter((action) =>
            action.id !== "local" && action.id !== "import"
          ),
        },
      },
    });
    state.selected = new Set(
      model.data.packages.filter((row) => row.selected)
        .map((row) => row.canonicalName),
    );
    if (event.action === BACK_EVENT) return { view: "back" };
    if (event.action === "refresh") continue;
    if (event.action === "sync") {
      await presentModal(packageSync);
      continue;
    }
    if (event.action === "install") return { view: "packageInstall" };
    if (event.action === "local") return { view: "packageLocal" };
    if (event.action === "import") return { view: "packageImport" };
    if (event.action === "export") {
      if (state.selected.size) {
        return { view: "packageExport", packageIds: [...state.selected] };
      }
      sendMessage(
        localizedText(msg("packages.select_packages_first")),
        "info",
      );
      continue;
    }
    if (event.action === "fetch" || event.action === "update") {
      if (!state.selected.size) {
        sendMessage(
          localizedText(msg("packages.select_packages_first")),
          "info",
        );
        continue;
      }
      let completed = 0, current = 0, skipped = 0, failed = 0;
      const errors: string[] = [];
      for (const packageId of state.selected) {
        try {
          if (event.action === "fetch") {
            const checked = await fetchPackageUpdate(packageId);
            state.updates.set(packageId, checked);
            if (checked.state === "unavailable" || !checked.current) skipped++;
            else {
              completed++;
              if (checked.state === "current") current++;
            }
          } else {
            const outcome = await applyPackageUpdate(
              packageId,
              state.updates.get(packageId),
            );
            if (outcome === "updated") completed++;
            else if (outcome === "current") current++;
            else skipped++;
          }
        } catch (error) {
          failed++;
          state.updates.set(packageId, { state: "failed" });
          if (errors.length < 10) {
            errors.push(
              `${packageId}: ${
                error instanceof Error ? error.message : String(error)
              }`.slice(0, 1000),
            );
          }
        }
      }
      sendMessage(
        `${
          event.action === "fetch"
            ? localizedText(msg("packages.fetched"))
            : localizedText(msg("packages.updated"))
        } ${completed}; ${current} up to date; ${skipped} skipped; ${failed} failed` +
          (errors.length ? `\n${errors.join("\n")}` : ""),
        failed ? "warning" : completed ? "success" : "info",
      );
      continue;
    }
    return event.action === "select" && typeof event.value === "string"
      ? { view: "package", packageId: event.value }
      : { view: "back" };
  }
}

export async function packageDetail(
  packageId: string,
  frame = new ScreenFrame(),
): Promise<ScreenResult> {
  const development = (await getSystemProfile()).role === "development";
  const Screen = z.object({
    source: sourceInfo.shape.source,
    secret: sourceInfo.shape.secretName,
    description: field(packageInfo.shape.description, {
      readOnly: true,
      length: "long",
    }),
    status: field(packageInfo.shape.status, {
      readOnly: true,
      length: "short",
    }),
    license: field(packageInfo.shape.license, {
      readOnly: true,
      length: "short",
    }),
    documentation: field(packageInfo.shape.documentationUrl, {
      readOnly: true,
      length: "long",
    }),
    issue: field(packageInfo.shape.issue, {
      readOnly: true,
      length: "long",
      control: "textarea",
      rowSpan: 2,
    }),
    services: z.array(z.object({
      id: serviceField,
      description: field(serviceInfo.shape.description, {
        label: msg("packages.service"),
      }),
      state: serviceInfo.shape.state,
      workers: runtimeInfo.shape.workerCount,
    })),
    programs: z.array(z.object({
      id: programField,
      description: field(programInfo.shape.description, {
        label: msg("packages.program"),
      }),
      kind: programInfo.shape.kind,
    })),
  });
  while (true) {
    const [inspection, services, index] = await Promise.all([
      packageAdmin.inspect(packageId),
      listServices<ServiceSummary>(),
      optionalPackageIndex(packageId),
    ]);
    const issue = [
      ...(inspection.validation_errors ?? []),
      ...(inspection.inspection_errors ?? []),
    ].join("\n");
    const model = {
      source: index?.source ?? "",
      secret: index?.secret ?? "",
      description: inspection.description ?? "",
      status: inspection.valid
        ? localizedText(msg("packages.ready"))
        : localizedText(msg("packages.needs_attention")),
      license: inspection.license ?? "",
      documentation: inspection.documentation_url ?? "",
      issue,
      services: services.filter((service) => service.package_id === packageId)
        .map((service) => ({
          id: service.service_id,
          description: service.description || service.service_id,
          state: service.state,
          workers: service.worker_count,
        })),
      programs: (inspection.programs ?? []).map((program) => ({
        id: program.program_id,
        description: program.description || program.program_id,
        kind: !program.valid || program.metadata_error
          ? localizedText(msg("packages.unavailable"))
          : program.uui
          ? localizedText(msg("packages.interactive"))
          : localizedText(msg("packages.background_job")),
      })),
    };
    const event = await callScreen({
      id: "core-admin-package-detail",
      title: msg("packages.package_packageid", { packageId: packageId }),
      description: development ? undefined : msg("packages.non_dev"),
      schema: Screen,
      model: frame.model(model),
      layout: {
        ...packageDetailLayout,
        root: {
          ...packageDetailLayout.root,
          children: packageDetailLayout.root.children.filter((child) =>
            (child.id !== "services" || model.services.length > 0) &&
            (child.id !== "programs" || model.programs.length > 0)
          ),
        },
      },
      controls: [
        { bind: "source" },
        { bind: "secret" },
        { bind: "description", hidden: !model.description },
        { bind: "status" },
        { bind: "license", hidden: !model.license },
        { bind: "documentation", hidden: !model.documentation },
        { bind: "issue", hidden: !issue },
        { bind: "services" },
        { bind: "programs" },
      ],
      header: {
        actions: [
          {
            id: "deploy",
            label: msg("packages.deploy_version"),
            kind: "primary",
          },
          ...(index !== undefined && (!index.local || !development)
            ? [{
              id: "versions",
              label: msg("packages.versions"),
              kind: "primary" as const,
            }]
            : []),
          { id: "refresh", label: msg("kernel_logs.refresh") },
          { id: "save-source", label: msg("packages.save_remote") },
          { id: "sync", label: msg("packages.synchronize") },
          ...(development
            ? [
              { id: "advanced", label: msg("layout.git_repository") },
              {
                id: "delete",
                label: msg("packages.delete_package"),
                kind: "danger" as const,
              },
            ]
            : [{ id: "repair", label: msg("packages.repair_upstream") }]),
        ],
      },
    });
    if (event.action === BACK_EVENT) return { view: "back" };
    if (event.action === "sync") {
      await presentModal(packageSync);
      continue;
    }
    if (event.action === "repair") {
      await presentModal(() =>
        packageRepair(
          packageId,
          model.source.includes("/the8020/deployments/peer/git/")
            ? ""
            : model.source,
          model.secret.startsWith("deployments.peer.") ? "" : model.secret,
        )
      );
      continue;
    }
    if (event.action === "save-source") {
      try {
        const [author, repository] = packageId.split("/");
        await packageAdmin.index.set({
          author: author!,
          repository: repository!,
          source: requiredSelection(model.source, "Git URL"),
          secret: model.secret,
          commit: index?.commit,
          tag: index?.tag,
        });
        sendMessage(
          localizedText(
            msg("package_management.saved_value1", { value1: packageId }),
          ),
          "success",
        );
      } catch (cause) {
        sendMessage(
          cause instanceof Error ? cause.message : String(cause),
          "error",
        );
      }
      continue;
    }
    if (event.action === "deploy") {
      await invokeProgram("the8020/deployments/deployments", [packageId]);
      continue;
    }
    if (event.action === "delete") {
      const confirmed = await confirmAction({
        id: "core-admin-package-delete",
        title: msg("packages.delete_packageid", { packageId: packageId }),
        message: localizedText(
          msg("packages.the_package_and_its_installed_source_will"),
        ),
        confirm: msg("packages.delete_package"),
        cancel: msg("packages.cancel"),
      });
      if (!confirmed) continue;
      try {
        await packageAdmin.delete(packageId, true);
        sendMessage(
          localizedText(
            msg("packages.deleted_packageid", { packageId: packageId }),
          ),
          "success",
        );
        return { view: "back" };
      } catch (error) {
        sendMessage(
          error instanceof Error
            ? error.message
            : localizedText(msg("packages.package_deletion_failed")),
          "error",
        );
      }
      continue;
    }
    if (event.action === "advanced") {
      const result = await presentModal(() => packageAdvanced(packageId));
      if (result.view !== "back") return result;
      continue;
    }
    if (event.action === "versions") {
      return { view: "packageVersions", packageId };
    }
    if (event.action === "select" && typeof event.value === "string") {
      if (event.bind === "services") {
        return { view: "service", serviceId: event.value };
      }
      if (event.bind === "programs") {
        return { view: "program", programId: event.value };
      }
    }
  }
}

export async function packageAdvanced(
  packageId: string,
  frame = new ScreenFrame(),
): Promise<ScreenResult> {
  while (true) {
    const [inspection, repository, index, services] = await Promise.all([
      packageAdmin.inspect(packageId),
      packageAdmin.repository.inspect(packageId),
      optionalPackageIndex(packageId),
      listServices<ServiceSummary>(),
    ]);
    const result: PackageInspectResult = { package: inspection, services };
    const model = packageDetailModel(
      result,
      repository,
      index?.secret ?? "",
    );
    const event = await callScreen({
      id: "core-admin-package-advanced",
      title: `${localizedText(msg("layout.git_repository"))} · ${packageId}`,
      schema: packageDetailSchema(
        repository,
        index !== undefined,
      ),
      model: frame.model(model),
      layout: packageAdvancedLayout,
      header: {
        actions: [
          { id: "fetch", label: msg("packages.fetch"), kind: "primary" },
          { id: "push", label: msg("packages.push") },
          { id: "checkout-branch", label: msg("packages.checkout_branch") },
          { id: "checkout-commit", label: msg("packages.checkout_commit") },
          ...(index === undefined
            ? []
            : [{ id: "save-secret", label: msg("packages.save_secret") }]),
          ...(repository.activation_ready
            ? [{ id: "save-remote", label: msg("packages.save_remote") }]
            : []),
          {
            id: "refresh",
            label: msg("packages.refresh"),
          },
        ],
      },
    });
    if (event.action === BACK_EVENT) return { view: "back" };
    if (
      event.action === "select" && typeof event.value === "string" &&
      event.value.startsWith("service:")
    ) return { view: "service", serviceId: event.value.slice(8) };
    if (
      event.action === "select" && event.bind === "programs" &&
      typeof event.value === "string"
    ) {
      return { view: "program", programId: event.value };
    }
    if (event.action === "refresh") continue;
    try {
      switch (event.action) {
        case "fetch":
          await packageAdmin.repository.fetch(packageId);
          sendMessage(
            localizedText(
              msg("packages.fetched_packageid", { packageId: packageId }),
            ),
            "success",
          );
          break;
        case "push":
          await packageAdmin.repository.push(packageId);
          sendMessage(
            localizedText(
              msg("packages.pushed_packageid", { packageId: packageId }),
            ),
            "success",
          );
          break;
        case "checkout-branch":
          await packageAdmin.repository.checkout({
            packageId,
            branch: requiredSelection(model.branch, "branch"),
          });
          sendMessage(
            localizedText(
              msg("packages.checked_out_branch_value1", {
                value1: model.branch,
              }),
            ),
            "success",
          );
          break;
        case "checkout-commit":
          await packageAdmin.repository.checkout({
            packageId,
            commit: requiredSelection(model.head, "commit"),
          });
          sendMessage(
            localizedText(
              msg("packages.checked_out_value1", {
                value1: model.head.slice(0, 12),
              }),
            ),
            "success",
          );
          break;
        case "save-secret":
          if (index === undefined) {
            throw new Error(
              await resolveMessage(
                messageSymbol("errors.package_has_no_desired_index_metadata"),
              ),
            );
          }
          await savePackageSecret(index, model.secretName);
          sendMessage(
            localizedText(
              msg("packages.saved_git_authentication_for_packageid", {
                packageId: packageId,
              }),
            ),
            "success",
          );
          break;
        case "save-remote": {
          const name = model.remoteName.trim() || "origin";
          await packageAdmin.repository.remote({
            package_id: packageId,
            name,
            url: requiredSelection(model.remoteUrl.trim(), "remote URL"),
          });
          sendMessage(
            localizedText(
              msg("packages.saved_remote_name_for_packageid", {
                name: name,
                packageId: packageId,
              }),
            ),
            "success",
          );
          break;
        }
      }
    } catch (error) {
      sendMessage(
        error instanceof Error
          ? error.message
          : localizedText(msg("package_management.package_operation_failed")),
        "error",
      );
    }
  }
}

async function optionalPackageIndex(
  packageId: string,
): Promise<PackageIndex | undefined> {
  try {
    return await packageAdmin.index.inspect(packageId);
  } catch (error) {
    if (error instanceof AdminCommandError && error.code === "not_found") {
      return undefined;
    }
    throw error;
  }
}

function requiredSelection(value: string, label: string): string {
  if (value.trim() === "") {
    throw new TypeError(
      localizedText(msg("ui.select_a_value1", { value1: label })),
    );
  }
  return value;
}

function savePackageSecret(
  index: PackageIndex,
  secret: string,
): Promise<PackageIndex> {
  return packageAdmin.index.set({
    author: index.author,
    repository: index.repository,
    source: index.source,
    commit: index.commit,
    tag: index.tag,
    local: index.local,
    secret,
  });
}
