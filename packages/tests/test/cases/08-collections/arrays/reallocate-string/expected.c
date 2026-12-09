#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string a = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_array_reallocate_string(&a, 6);
    tsc_out_u64((uint64_t)a.capacity);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
    return 0;
}
