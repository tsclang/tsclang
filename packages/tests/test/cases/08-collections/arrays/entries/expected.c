#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { int32_t _0; int32_t _1; } Tuple_i32_i32;
typedef struct { Tuple_i32_i32 *data; size_t length; size_t capacity; } Array_Tuple_i32_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {10, 20, 30};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 3, .capacity = 3};
    Array_Tuple_i32_i32 _ent_2 = tsc_array_entries_i32(a);
    for (size_t _i_0 = 0; _i_0 < _ent_2.length; _i_0++) {
        const int32_t i = (int32_t)_i_0;
        const int32_t v = _ent_2.data[_i_0]._1;
        tsc_out_i32(i);
        tsc_out_ch('\n');
        tsc_out_i32(v);
        tsc_out_ch('\n');
    }
    tsc_array_free_i32(&a);
    return 0;
}
