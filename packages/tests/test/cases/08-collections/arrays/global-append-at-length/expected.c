#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

#define tsc_array_push_i32(arr, ...) do { Array_i32 *_a_ = (arr); int32_t _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (int32_t*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(int32_t)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 g = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_array_push_i32(&g, 9);
    tsc_out_u64((uint64_t)g.length);
    tsc_out_ch('\n');
    tsc_out_i32(g.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&g);
    return 0;
}
