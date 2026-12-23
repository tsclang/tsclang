#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

#define tsc_array_push_i32(arr, ...) do { Array_i32 *_a_ = (arr); int32_t _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (int32_t*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(int32_t)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

void _tsc_main(void) {
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 3, .capacity = 3};
    Array_i32 b = tsc_array_slice_i32(a, 1, (int32_t)a.length);
    tsc_array_push_i32(&b, 9);
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    tsc_out_i32(b.data[(size_t)(b.length - 1)]);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&b);
    tsc_array_free_i32(&a);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
