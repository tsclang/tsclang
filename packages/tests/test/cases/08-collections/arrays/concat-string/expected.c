#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("hello"), STR_LIT("world")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string a = {.data = _d_1, .length = 2, .capacity = 2};
    String _lit_2[] = {STR_LIT("foo")};
    String *_d_3 = (String*)_tsc_arr_data_alloc(1 * sizeof(String));
    memcpy(_d_3, _lit_2, 1 * sizeof(String));
    Array_string b = {.data = _d_3, .length = 1, .capacity = 1};
    Array_string c = tsc_array_concat_string(a, b);
    tsc_out_u64((uint64_t)c.length);
    tsc_out_ch('\n');
    tsc_out_string(c.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_string(&c);
    tsc_array_free_string(&b);
    tsc_array_free_string(&a);
    return 0;
}
