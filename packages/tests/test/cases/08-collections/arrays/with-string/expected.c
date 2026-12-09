#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 3, .capacity = 3};
    Array_string arr2 = tsc_array_with_string(arr, 1, STR_LIT("x"));
    tsc_out_string(arr2.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr2);
    tsc_array_free_string(&arr);
    return 0;
}
