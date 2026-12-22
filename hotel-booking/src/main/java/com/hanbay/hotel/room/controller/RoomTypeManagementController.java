package com.hanbay.hotel.room.controller;

import com.hanbay.hotel.common.response.*;
import com.hanbay.hotel.room.domain.Amenity;
import com.hanbay.hotel.room.domain.RoomTypeStatus;
import com.hanbay.hotel.room.dto.*;
import com.hanbay.hotel.room.dto.request.RoomTypeWriteRequest;
import com.hanbay.hotel.room.service.RoomTypeManagementService;
import jakarta.validation.Valid;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("${api.prefix:/api/v1}/management/room-types")
@RequiredArgsConstructor
@PreAuthorize("hasRole('MANAGER')")
public class RoomTypeManagementController {
    private final RoomTypeManagementService service;

    @GetMapping
    public ApiResponse<PageResponse<RoomTypeManagementResponse>> list(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String sort,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) UUID categoryId,
            @RequestParam(required = false) RoomTypeStatus status) {
        if (search != null || categoryId != null || status != null)
            return ApiResponse.success(service.list(page, size, sort, search, categoryId, status));
        return ApiResponse.success(sort == null ? service.list(page, size) : service.list(page, size, sort));
    }

    @GetMapping("/amenities")
    public ApiResponse<List<Amenity>> amenities() {
        return ApiResponse.success(service.amenities());
    }

    @GetMapping("/{id}")
    public ApiResponse<RoomTypeManagementResponse> detail(@PathVariable UUID id) {
        return ApiResponse.success(service.detail(id));
    }

    @PostMapping
    public ApiResponse<RoomTypeManagementResponse> create(@Valid @RequestBody RoomTypeWriteRequest r) {
        return ApiResponse.success(service.save(null, r));
    }

    @PutMapping("/{id}")
    public ApiResponse<RoomTypeManagementResponse> update(
            @PathVariable UUID id, @Valid @RequestBody RoomTypeWriteRequest r) {
        return ApiResponse.success(service.save(id, r));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> delete(@PathVariable UUID id) {
        service.delete(id);
        return ApiResponse.success("Đã vô hiệu hóa loại phòng", null);
    }
}
