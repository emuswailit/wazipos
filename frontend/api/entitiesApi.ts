import client from "./client";
import clientWithCache from "./clientWithCache";
import multipartClient from "./multipartClient";

const entitiesAction = (data: any) =>
  clientWithCache.post("/authentication/entities", data);

/**
 * The background entities sync (context/EntitiesSyncContext): the whole list in one reply,
 * which can take longer than the usual 15 s while the app's other syncs start up. It gets
 * 60 s; the saved list stays on screen meanwhile.
 */
const ENTITIES_SYNC_TIMEOUT_MS = 60000;
const entitiesSyncAction = (data: any) =>
  clientWithCache.post("/authentication/entities", data, { timeout: ENTITIES_SYNC_TIMEOUT_MS });

const adminUpdateEntity = (data: any, onUploadProgress: any) => {
  return client.post("/authentication/entities", data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const verifyEntityDocument = (data: any) => {
  return client.post("/authentication/entities", data);
};
const deleteEntityDocument = (data: any) => {
  return client.post("/authentication/entities", data);
};
const deleteEntityPicture = (data: any) => {
  return client.post("/authentication/entities", data);
};
const verifyEntity = (data: any) => {
  return client.post("/authentication/entities/admin", data);
};
/** WaziPOS admins: turn a business on / off (deactivated = nobody can work in it). */
const setEntityActive = (entity: string, active: boolean, reason?: string) =>
  client.post("/authentication/entities/admin", { action: "SetEntityActive", entity, active, reason });
/** WaziPOS admins: mark / unmark a demo business (seen only in Demo mode, no real money). */
const setEntityDemo = (entity: string, is_demo: boolean) =>
  client.post("/authentication/entities/admin", { action: "SetEntityDemo", entity, is_demo });

const addEntity = (switchEntity: any, onUploadProgress: any) => {
  const data = new FormData();
  data.append("title", switchEntity.title);
  data.append("entity_ownership", switchEntity.entity_ownership.title);
  data.append("entity_type", switchEntity.entity_type.title);
  data.append("country", switchEntity.country.id);

  if (switchEntity.road) data.append("road", switchEntity.road);
  if (switchEntity.town) data.append("town", switchEntity.town);
  if (switchEntity.county) data.append("county", switchEntity.county.id);
  if (switchEntity.description) data.append("description", switchEntity.description);

  if (switchEntity.images && switchEntity.images.length > 0) {
    switchEntity.images.forEach((image: any, index: number) => {
      let uriParts = image.split(".");
      let fileType = uriParts[uriParts.length - 1];
      data.append("images", {
        uri: image,
        name: switchEntity.title + index + "." + fileType,
        type: `image/${fileType}`,
      } as any);
    });
  }
  if (switchEntity.licences && switchEntity.licences.length > 0) {
    switchEntity.licences.forEach((image: any, index: number) => {
      let uriParts = image.split(".");
      let fileType = uriParts[uriParts.length - 1];
      data.append("licences", {
        uri: image,
        name: switchEntity.title + index + "." + fileType,
        type: `image/${fileType}`,
      } as any);
    });
  }

  return client.post(`/authentication/entities/create`, data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const updateEntity = (switchEntity: any, id: any, onUploadProgress: any) => {
  const data = new FormData();
  data.append("title", switchEntity.title);
  data.append("entity_ownership", switchEntity.entity_ownership.title);
  data.append("entity_type", switchEntity.entity_type.title);
  data.append("country", switchEntity.country.id);

  if (switchEntity.road) data.append("road", switchEntity.road);
  if (switchEntity.town) data.append("town", switchEntity.town);
  if (switchEntity.county) data.append("county", switchEntity.county.id);
  if (switchEntity.description) data.append("description", switchEntity.description);

  if (switchEntity.images && switchEntity.images.length > 0) {
    switchEntity.images.forEach((image: any, index: number) => {
      let uriParts = image.split(".");
      let fileType = uriParts[uriParts.length - 1];
      data.append("images", {
        uri: image,
        name: switchEntity.title + index + "." + fileType,
        type: `image/${fileType}`,
      } as any);
    });
  }

  if (switchEntity.licences && switchEntity.licences.length > 0) {
    switchEntity.licences.forEach((image: any, index: number) => {
      let uriParts = image.split(".");
      let fileType = uriParts[uriParts.length - 1];
      data.append("licences", {
        uri: image,
        name: switchEntity.title + index + "." + fileType,
        type: `image/${fileType}`,
      } as any);
    });
  }

  return client.patch(`/authentication/entities/${id}/update`, data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const getAllEntities = () =>
  clientWithCache.post("/authentication/entities", {
    action: "GetAllEntities",
  });

/** Banks (entities of type "Bank") with their active branches. */
const getBanks = (data: { search?: string; page_size?: number } = {}) =>
  client.post("/authentication/entities", { action: "GetBanks", page_size: 500, ...data });

const getRetailEntitiesAction = (data: any) =>
  client.post("/authentication/entities", data);

const getEntitiesPendingVerification = () =>
  client.post("/authentication/entities/admin", {
    action: "EntitiesPendingVerification",
  });

const getUserEntities = () =>
  client.post("/authentication/entities", {
    action: "GetUserEntities",
  });

const getUserEmployerEntities = () =>
  client.post("/authentication/entities", {
    action: "GetUserEmployerEntities",
  });

const getManufacturers = () =>
  client.post("/authentication/entities", {
    action: "GetManufacturerEntities",
  });

const switchEntity = (id: any, onUploadProgress: any) => {
  return client.post(
    "/authentication/entities",
    {
      action: "SwitchToEntity",
      entity: id,
    },
    {
      onUploadProgress: (progress: any) =>
        onUploadProgress(progress.loaded / progress.total),
    }
  );
};

const searchEntity = (search_param: any) => {
  return client.post("/authentication/entities", {
    action: "SearchEntities",
    search_param: search_param,
  });
};

const searchWholesalers = (search_param: any) => {
  return client.post("/authentication/entities", {
    action: "SearchWholesalers",
    searchQuery: search_param,
  });
};

const addToFavorites = (id: any) => {
  return client.post("/authentication/entities", {
    action: "FavoriteEntity",
    entity: id,
  });
};

const getFavoriteUserEntities = () => {
  return client.post("/authentication/entities", {
    action: "GetFavoriteEntities",
  });
};

const getEntityRoles = (id: any) => {
  return client.post("/authentication/roles", {
    action: "GetEntityRoles",
    entity: id,
  });
};

const getClusters = () => {
  return client.post("/authentication/clusters", {
    action: "GetClusters",
  });
};

const addRole = (data: any) => {
  return client.post("/authentication/roles", data);
};

const updateRole = (data: any) => {
  return client.post("/authentication/roles", data);
};

const getEntityAdverts = () => {
  return client.post("/employees/adverts", {
    action: "GetAdverts",
  });
};

const getCadres = () => {
  return client.post("/authentication/cadres", {
    action: "GetCadres",
  });
};

const createDesignation = (data: any, onUploadProgress: any) => {
  return client.post("/employees/designations", data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const updateDesignation = (data: any, onUploadProgress: any) => {
  return client.post("/employees/designations", data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const getEntityDesignations = () => {
  return client.post("/employees/designations", {
    action: "EntityDesignations",
  });
};

const getEntityDepartments = (id: any) => {
  return client.post("/authentication/departments", {
    action: "GetEntityDepartments",
    entity: id,
  });
};

const addDepartment = (data: any, onUploadProgress: any) => {
  return client.post("/authentication/departments", data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const updateDepartment = (data: any, onUploadProgress: any) => {
  return client.post("/authentication/departments", data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const addAdvert = (data: any, onUploadProgress: any) => {
  return client.post("/employees/adverts", data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const updateAdvert = (data: any, onUploadProgress: any) => {
  return client.post("/employees/adverts", data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const uploadEntityLicences = (userDocuments: any, id: any, onUploadProgress: any) => {
  const data = new FormData();
  data.append("licence_number", userDocuments.licence_number);
  data.append("licence_type", userDocuments.licence_type);

  userDocuments.licences.forEach((image: any, index: number) => {
    let uriParts = image.split(".");
    let fileType = uriParts[uriParts.length - 1];
    data.append("licences", {
      uri: image,
      name: userDocuments.title + index + "." + fileType,
      type: `image/${fileType}`,
    } as any);
  });

  return client.patch(`/authentication/entities/${id}/licences`, data, {
    onUploadProgress: (progress: any) =>
      onUploadProgress(progress.loaded / progress.total),
  });
};

const deleteUserImage = (data: any) => {
  return client.post("/authentication/images", data);
};

const collectionAccountAction = (data: any) => {
  return client.post("/authentication/accounts/collection", data);
};

const settlementAccountAction = (data: any) => {
  return client.post("/authentication/accounts/settlement", data);
};

const createAgentEntity = (data: any) => {
  return multipartClient.post("/authentication/entities/create/agent", data);
};

const createUserEntity = (data: any) => {
  return multipartClient.post("/authentication/entities/create", data);
};

export default {
  setEntityActive,
  setEntityDemo,
  entitiesAction,
  entitiesSyncAction,
  getBanks,
  searchWholesalers,
  adminUpdateEntity,
  addEntity,
  getUserEntities,
  getUserEmployerEntities,
  getFavoriteUserEntities,
  updateEntity,
  getAllEntities,
  getRetailEntitiesAction,
  switchEntity,
  getManufacturers,
  searchEntity,
  addToFavorites,
  getEntityRoles,
  getClusters,
  addRole,
  updateRole,
  getEntityAdverts,
  getCadres,
  createDesignation,
  updateDesignation,
  getEntityDesignations,
  addAdvert,
  updateAdvert,
  getEntityDepartments,
  addDepartment,
  updateDepartment,
  uploadEntityLicences,
  verifyEntity,
  verifyEntityDocument,
  deleteEntityDocument,
  deleteEntityPicture,
  deleteUserImage,
  collectionAccountAction,
  settlementAccountAction,
  getEntitiesPendingVerification,
  createAgentEntity,
  createUserEntity,
};