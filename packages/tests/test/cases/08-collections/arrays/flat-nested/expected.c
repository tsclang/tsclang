#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 *data; size_t length; size_t capacity; } Array_Array_i32;

#define tsc_array_free_Array_i32(arr) do { Array_Array_i32 *_a_ = (arr); if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)

int main(void) {
    TSC_INIT();
    int32_t _arr_data_0[] = {1, 2};
    int32_t _arr_data_1[] = {3, 4, 5};
    int32_t _arr_data_2[] = {6};
    Array_i32 _lit_3[] = {(Array_i32){.data = _arr_data_0, .length = 2, .capacity = 2}, (Array_i32){.data = _arr_data_1, .length = 3, .capacity = 3}, (Array_i32){.data = _arr_data_2, .length = 1, .capacity = 1}};
    Array_i32 *_d_4 = (Array_i32*)_tsc_arr_data_alloc(3 * sizeof(Array_i32));
    memcpy(_d_4, _lit_3, 3 * sizeof(Array_i32));
    Array_Array_i32 arr = {.data = _d_4, .length = 3, .capacity = 3};
    Array_i32 flat = tsc_array_flat_Array_i32(arr);
    tsc_out_u64((uint64_t)flat.length);
    tsc_out_ch('\n');
    tsc_out_i32(flat.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(flat.data[4]);
    tsc_out_ch('\n');
    tsc_array_free_Array_i32(&arr);
    return 0;
}
