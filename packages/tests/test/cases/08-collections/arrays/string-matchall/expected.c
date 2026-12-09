#include "runtime.h"
#include "std/regex.h"

typedef struct { Array_string *data; size_t length; size_t capacity; } Array_Array_string;

static inline void tsc_array_free_Array_string(Array_Array_string *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_string(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("ab1cd2ef3");
    TscRegex r = tsc_regex_compile(STR_LIT("."));
    Array_Array_string matches = tsc_regex_match_all(&r, s);
    tsc_out_u64((uint64_t)matches.length);
    tsc_out_ch('\n');
    tsc_out_string(matches.data[0].data[0]);
    tsc_out_ch('\n');
    tsc_out_string(matches.data[1].data[0]);
    tsc_out_ch('\n');
    tsc_array_free_Array_string(&matches);
    tsc_regex_free(&r);
    tsc_string_release(s);
    return 0;
}
