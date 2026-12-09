#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;

int main(void) {
    TSC_INIT();
    Point p = {0};
    p.x = 10;
    p.y = 20;
    Point _obj_0 = p;
    String _lit_2[] = {STR_LIT("x"), STR_LIT("y")};
    String *_d_3 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_3, _lit_2, 2 * sizeof(String));
    Array_string _keys_1 = {.data = _d_3, .length = 2, .capacity = 2};
    Array_string keys = _keys_1;
    tsc_out_u64((uint64_t)keys.length);
    tsc_out_ch('\n');
    tsc_out_string(keys.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(keys.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_string(&keys);
    return 0;
}
