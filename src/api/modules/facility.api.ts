import { apiClient } from '../client';
import { ENDPOINTS } from '../endpoints';
import {
  MapResponse,
  MapPresentationPublishedResponse,
  FloorResponse,
  RoomDto,
  ZoneDto,
  EndpointResponse,
  EndpointGroupResponse,
  EndpointGroupMemberResponse,
  JobEventResponse,
  PageResponse,
  HospitalInformationRequest,
  HospitalInformationResponse,
} from '../types';

async function getAllPages<T>(
  fetchPage: (page: number, size: number) => Promise<PageResponse<T>>
): Promise<T[]> {
  const size = 100;
  const first = await fetchPage(0, size);
  const content = [...(first.content || [])];
  for (let page = 1; page < first.totalPages; page += 1) {
    const next = await fetchPage(page, size);
    content.push(...(next.content || []));
  }
  return content;
}

async function operationalRooms(): Promise<RoomDto[]> {
  const rooms = await getAllPages((page, size) => apiClient.get<PageResponse<RoomDto>>(`${ENDPOINTS.FACILITY.ROOMS}?page=${page}&size=${size}`));
  if (rooms.every(room => typeof room.operational === 'boolean')) return rooms.filter(room => room.active !== false && room.operational);
  const [maps, points, floors] = await Promise.all([
    getAllPages((page, size) => apiClient.get<PageResponse<MapResponse>>(`${ENDPOINTS.FACILITY.MAPS}?page=${page}&size=${size}`)),
    getAllPages((page, size) => apiClient.get<PageResponse<EndpointResponse>>(`${ENDPOINTS.FACILITY.ENDPOINTS}?page=${page}&size=${size}`)),
    getAllPages((page, size) => apiClient.get<PageResponse<FloorResponse>>(`${ENDPOINTS.FACILITY.FLOORS}?page=${page}&size=${size}`)),
  ]);
  return rooms.filter(room => room.active !== false && !floors.some(floor => floor.floorId === room.floorId && floor.active === false)
    && points.some(point => point.roomId === room.roomId && point.active !== false
      && maps.some(map => map.mapId === point.mapId && map.status === 'ACTIVE' && map.floorId === room.floorId)));
}

/**
 * Facility & Operations API Module (Staff Operations)
 * Truy vấn bản đồ, tầng, phòng, zone, tọa độ điểm đến (waypoints), nhóm điểm đến và sự kiện nhiệm vụ
 * Khớp 100% với Swagger Backend MediAssistRover
 */

export const facilityApi = {
  // 1. Bản đồ (Maps)
  async getMaps(page = 0, size = 10): Promise<PageResponse<MapResponse>> {
    return apiClient.get<PageResponse<MapResponse>>(
      `${ENDPOINTS.FACILITY.MAPS}?page=${page}&size=${size}`
    );
  },

  async getMapDetail(id: string): Promise<MapResponse> {
    return apiClient.get<MapResponse>(ENDPOINTS.FACILITY.MAP_DETAIL(id));
  },

  async getMapImageMetadata(id: string): Promise<Record<string, any>> {
    return apiClient.get<Record<string, any>>(ENDPOINTS.FACILITY.MAP_IMAGE_METADATA(id));
  },

  async getMapPublishedPresentation(id: string): Promise<MapPresentationPublishedResponse | null> {
    try {
      return await apiClient.get<MapPresentationPublishedResponse>(
        ENDPOINTS.FACILITY.MAP_PRESENTATION_PUBLISHED(id)
      );
    } catch (error: any) {
      if (error?.status === 404) return null;
      throw error;
    }
  },

  async getAllMaps(): Promise<MapResponse[]> {
    return getAllPages((page, size) => this.getMaps(page, size));
  },

  // 2. Tầng (Floors)
  async getFloors(page = 0, size = 10): Promise<PageResponse<FloorResponse>> {
    return apiClient.get<PageResponse<FloorResponse>>(
      `${ENDPOINTS.FACILITY.FLOORS}?page=${page}&size=${size}`
    );
  },

  async getFloorDetail(id: string): Promise<FloorResponse> {
    return apiClient.get<FloorResponse>(ENDPOINTS.FACILITY.FLOOR_DETAIL(id));
  },

  async getAllFloors(): Promise<FloorResponse[]> {
    return getAllPages((page, size) => this.getFloors(page, size));
  },

  // 3. Phòng (Rooms)
  async getRooms(page = 0, size = 10): Promise<PageResponse<RoomDto>> {
    const rooms = await operationalRooms();
    return { content: rooms.slice(page * size, (page + 1) * size), page, size, totalElements: rooms.length,
      totalPages: Math.ceil(rooms.length / size), first: page === 0, last: (page + 1) * size >= rooms.length };
  },

  async getRoomDetail(id: string): Promise<RoomDto> {
    return apiClient.get<RoomDto>(ENDPOINTS.FACILITY.ROOM_DETAIL(id));
  },

  async getAllRooms(): Promise<RoomDto[]> {
    return operationalRooms();
  },

  // 4. Phân khu (Zones)
  async getZones(page = 0, size = 10): Promise<PageResponse<ZoneDto>> {
    return apiClient.get<PageResponse<ZoneDto>>(
      `${ENDPOINTS.FACILITY.ZONES}?page=${page}&size=${size}`
    );
  },

  async getZoneDetail(id: string): Promise<ZoneDto> {
    return apiClient.get<ZoneDto>(ENDPOINTS.FACILITY.ZONE_DETAIL(id));
  },

  async getAllZones(): Promise<ZoneDto[]> {
    return getAllPages((page, size) => this.getZones(page, size));
  },

  // 5. Tọa độ điểm đến / Waypoints (Endpoints)
  async getEndpoints(page = 0, size = 10): Promise<PageResponse<EndpointResponse>> {
    return apiClient.get<PageResponse<EndpointResponse>>(
      `${ENDPOINTS.FACILITY.ENDPOINTS}?page=${page}&size=${size}`
    );
  },

  async getEndpointDetail(id: string): Promise<EndpointResponse> {
    return apiClient.get<EndpointResponse>(ENDPOINTS.FACILITY.ENDPOINT_DETAIL(id));
  },

  async getAllEndpoints(): Promise<EndpointResponse[]> {
    return getAllPages((page, size) => this.getEndpoints(page, size));
  },

  // 6. Nhóm điểm đến (Endpoint Groups & Room-Pair Fallback)
  async getEndpointGroups(page = 0, size = 10): Promise<PageResponse<EndpointGroupResponse>> {
    return apiClient.get<PageResponse<EndpointGroupResponse>>(
      `${ENDPOINTS.FACILITY.ENDPOINT_GROUPS}?page=${page}&size=${size}`
    );
  },

  async getAllEndpointGroups(): Promise<EndpointGroupResponse[]> {
    return getAllPages((page, size) => this.getEndpointGroups(page, size));
  },

  async getEndpointGroupMembers(
    page = 0,
    size = 100
  ): Promise<PageResponse<EndpointGroupMemberResponse>> {
    return apiClient.get<PageResponse<EndpointGroupMemberResponse>>(
      `${ENDPOINTS.FACILITY.ENDPOINT_GROUP_MEMBERS}?page=${page}&size=${size}`
    );
  },

  async getAllEndpointGroupMembers(): Promise<EndpointGroupMemberResponse[]> {
    return getAllPages((page, size) => this.getEndpointGroupMembers(page, size));
  },

  // 7. Lịch sử sự kiện tiến trình của nhiệm vụ (Job Events)
  async getJobEvents(jobId: string): Promise<JobEventResponse[]> {
    return apiClient.get<JobEventResponse[]>(ENDPOINTS.JOBS.EVENTS(jobId));
  },

  // 8. Các loại bước quy trình (Step Types)
  async getStepTypes(): Promise<string[]> {
    return apiClient.get<string[]>(ENDPOINTS.WORKFLOWS.STEP_TYPES);
  },

  // 9. Thông tin Bệnh viện (Hospital Information - Staff Operations)
  async getHospitalInformation(page = 0, size = 10): Promise<PageResponse<HospitalInformationResponse>> {
    return apiClient.get<PageResponse<HospitalInformationResponse>>(
      `${ENDPOINTS.FACILITY.HOSPITAL_INFO}?page=${page}&size=${size}`
    );
  },

  async createHospitalInformation(data: HospitalInformationRequest): Promise<HospitalInformationResponse> {
    return apiClient.post<HospitalInformationResponse>(
      ENDPOINTS.FACILITY.HOSPITAL_INFO,
      data
    );
  },
};
