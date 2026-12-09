#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int32_t sum_ref_Array_i32(const Array_i32 *data) {
    int32_t total = 0;
    for (int32_t i = 0; i < data->length; i++) {
        total = (int32_t)((uint32_t)total + (uint32_t)data->data[i]);
    }
    return total;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 data = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_out_i32(sum_ref_Array_i32(&data));
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)data.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&data);
    return 0;
}
