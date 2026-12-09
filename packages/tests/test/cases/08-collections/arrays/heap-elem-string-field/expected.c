#include "runtime.h"
#include <stdlib.h>

typedef struct { String name; } Person;
typedef struct { Person * *data; size_t length; size_t capacity; } Array_Person;

#define tsc_array_free_Person(arr) do { Array_Person *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { Person_free(_a_->data[_i_]); tsc_free(_a_->data[_i_]); } } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Person(arr, ...) do { Array_Person *_a_ = (arr); Person * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Person **)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Person *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Person Person_new(String n) {
    Person self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Person_free(Person *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void _tsc_main(void) {
    Array_Person arr = {.data = NULL, .length = 0, .capacity = 0};
    Person *_heap_0 = (Person *)tsc_malloc(sizeof(Person));
    *_heap_0 = Person_new(STR_LIT("Ada"));
    tsc_array_push_Person(&arr, _heap_0);
    Person *_heap_1 = (Person *)tsc_malloc(sizeof(Person));
    *_heap_1 = Person_new(STR_LIT("Bob"));
    tsc_array_push_Person(&arr, _heap_1);
    tsc_out_string(arr.data[0]->name);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[1]->name);
    tsc_out_ch('\n');
    tsc_array_free_Person(&arr);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
