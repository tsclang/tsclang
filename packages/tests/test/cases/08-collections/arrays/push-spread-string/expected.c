#include "runtime.h"

int main(void) {
    TSC_INIT();
    Array_string a = {.data = NULL, .length = 0, .capacity = 0};
    String _lit_0[] = {STR_LIT("x"), STR_LIT("y")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string b = {.data = _d_1, .length = 2, .capacity = 2};
    for (size_t _spi_2 = 0; _spi_2 < b.length; _spi_2++) {
        tsc_array_push_string(&a, tsc_string_clone(b.data[_spi_2]));
    }
    (a).length;
    tsc_array_push_string(&a, STR_LIT("z"));
    tsc_out_string(tsc_array_join_string(a, STR_LIT("|")));
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    tsc_out_string(b.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
    tsc_array_free_string(&b);
    return 0;
}
