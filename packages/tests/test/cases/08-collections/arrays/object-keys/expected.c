#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;

int main(void) {
    TSC_INIT();
    Point p = {0};
    p.x = 10;
    p.y = 20;
    Point _obj_0 = p;
    String _keys_1_data[] = {STR_LIT("x"), STR_LIT("y")};
    Array_string _keys_1 = {.data = _keys_1_data, .length = 2, .capacity = 2};
    Array_string keys = _keys_1;
    tsc_out_u64((uint64_t)keys.length);
    tsc_out_ch('\n');
    tsc_out_string(keys.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(keys.data[1]);
    tsc_out_ch('\n');
    return 0;
}
