#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("foo"), STR_LIT("bar"), STR_LIT("baz")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string a = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_out_i32((int)tsc_array_index_of_string(a, STR_LIT("bar")));
    tsc_out_ch('\n');
    tsc_out_i32((int)tsc_array_index_of_string(a, STR_LIT("qux")));
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
    return 0;
}
